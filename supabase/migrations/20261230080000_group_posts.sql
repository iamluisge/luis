-- Publicación: los productos elegidos salen al grupo de WhatsApp de uno en uno, primero sus fotos y después su texto.
-- La fila vive en la base de datos: sigue saliendo aunque se cierre la página.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

create table if not exists public.group_posts (
  id bigint generated always as identity primary key,
  product_id uuid references public.inventory_products (id) on delete set null,
  name text not null,
  -- El chat del grupo en WhaTicket.
  ticket uuid not null,
  photos text[] not null check (cardinality(photos) between 1 and 50),
  body text not null,
  -- Por dónde va: cuántas fotos salieron. Cuando salieron todas, toca el texto.
  step integer not null default 0,
  status text not null default 'waiting' check (status in ('waiting', 'sent', 'failed', 'cancelled')),
  attempts integer not null default 0,
  problem text,
  -- El último mensaje que salió, para confirmar que llegó antes de mandar el texto.
  last_message text,
  claimed_at timestamptz,
  queued_by uuid,
  created_at timestamptz not null default now(),
  done_at timestamptz
);
create index if not exists group_posts_open on public.group_posts (id) where status in ('waiting', 'failed');
alter table public.group_posts enable row level security;
revoke all on public.group_posts from public, anon, authenticated, service_role;

-- Cuándo puede salir lo próximo: 3 segundos entre las fotos y el texto, y entre un producto y otro.
create table if not exists public.group_posts_clock (
  id boolean primary key default true check (id),
  next_at timestamptz not null default now()
);
alter table public.group_posts_clock enable row level security;
revoke all on public.group_posts_clock from public, anon, authenticated, service_role;
insert into public.group_posts_clock default values on conflict do nothing;

create or replace function public.queue_group_posts(p_ticket uuid, p_by uuid, p_rows jsonb)
returns integer language plpgsql security definer set search_path = ''
as $$
declare
  added integer;
begin
  perform pg_advisory_xact_lock(hashtext('group_posts'));
  -- El mismo producto no se pone dos veces en la fila.
  insert into public.group_posts (product_id, name, ticket, photos, body, queued_by)
  select (line.item ->> 'product')::uuid, line.item ->> 'name', p_ticket, array(select jsonb_array_elements_text(line.item -> 'photos')), line.item ->> 'body', p_by
  from jsonb_array_elements(p_rows) with ordinality as line (item, place)
  where not exists (select 1 from public.group_posts open where open.status in ('waiting', 'failed') and open.product_id = (line.item ->> 'product')::uuid)
  order by line.place;
  get diagnostics added = row_count;
  return added;
end;
$$;

-- Lo próximo que toca. Nada se adelanta: mientras algo esté saliendo o el anterior haya fallado, se espera.
create or replace function public.claim_group_step()
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  post public.group_posts;
begin
  perform pg_advisory_xact_lock(hashtext('group_posts'));
  select * into post from public.group_posts where status in ('waiting', 'failed') order by id limit 1 for update;
  if post.id is null or post.status = 'failed' then return jsonb_build_object('state', 'empty'); end if;
  if post.claimed_at < now() - interval '2 minutes' then
    -- Se quedó a medias: no se sabe si salió, y no se repite solo.
    update public.group_posts set status = 'failed', problem = 'unknown', claimed_at = null where id = post.id;
    return jsonb_build_object('state', 'empty');
  end if;
  if post.claimed_at is not null or exists (select 1 from public.group_posts_clock where next_at > now()) then return jsonb_build_object('state', 'busy'); end if;
  update public.group_posts set claimed_at = now(), attempts = attempts + 1 where id = post.id;
  return jsonb_build_object('state', 'send', 'id', post.id, 'ticket', post.ticket, 'photo', post.photos[post.step + 1], 'body', post.body, 'after', post.last_message);
end;
$$;

-- "sent": salió. "retry": todavía no se pudo, y se intenta en 10 segundos. Con cualquier otra cosa se detiene y dice por qué.
create or replace function public.finish_group_step(p_id bigint, p_result text, p_message text default null)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  post public.group_posts;
  total integer;
begin
  perform pg_advisory_xact_lock(hashtext('group_posts'));
  select * into post from public.group_posts where id = p_id and claimed_at is not null for update;
  if post.id is null then return; end if;
  total := cardinality(post.photos);
  if p_result = 'sent' then
    update public.group_posts set step = step + 1, attempts = 0, problem = null, claimed_at = null, last_message = coalesce(p_message, last_message),
      -- Si se detuvo mientras salía, se queda detenido.
      status = case when status = 'waiting' and step = total then 'sent' else status end,
      done_at = case when step = total then now() else done_at end
    where id = p_id;
    update public.group_posts_clock set next_at = now() + case when post.step + 1 < total then interval '1 second' else interval '3 seconds' end;
  elsif p_result = 'retry' and post.attempts < 6 then
    update public.group_posts set claimed_at = null where id = p_id;
    update public.group_posts_clock set next_at = now() + interval '10 seconds';
  else
    update public.group_posts set claimed_at = null, problem = case when p_result = 'retry' then 'unconfirmed' else p_result end,
      status = case when status = 'waiting' then 'failed' else status end where id = p_id;
  end if;
end;
$$;

revoke all on function public.queue_group_posts(uuid, uuid, jsonb), public.claim_group_step(), public.finish_group_step(bigint, text, text) from public, anon, authenticated;
grant execute on function public.queue_group_posts(uuid, uuid, jsonb), public.claim_group_step(), public.finish_group_step(bigint, text, text) to service_role;

-- Lo que ve quien publica: cómo va lo de las últimas horas y cuándo se publicó cada producto por última vez.
create or replace function public.group_posts_state()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin']);
  return jsonb_build_object(
    'posts', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'status', status, 'step', step, 'photos', cardinality(photos), 'problem', problem) order by id), '[]')
      from public.group_posts where status in ('waiting', 'failed') or (status = 'sent' and done_at > now() - interval '12 hours')),
    'posted', (select coalesce(jsonb_object_agg(product_id, last), '{}') from (
      select product_id, max(done_at) as last from public.group_posts where status = 'sent' and product_id is not null group by product_id) latest));
end;
$$;

-- "again": manda otra vez lo que falló. "skip": eso ya salió, sigue con lo próximo. "stop": no sale nada más.
create or replace function public.control_group_posts(p_action text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin']);
  perform pg_advisory_xact_lock(hashtext('group_posts'));
  if p_action = 'stop' then
    update public.group_posts set status = 'cancelled', done_at = now() where status in ('waiting', 'failed');
  elsif p_action = 'skip' then
    update public.group_posts set step = step + 1, attempts = 0, problem = null, last_message = null,
      status = case when step >= cardinality(photos) then 'sent' else 'waiting' end,
      done_at = case when step >= cardinality(photos) then now() end where status = 'failed';
  elsif p_action = 'again' then
    update public.group_posts set status = 'waiting', attempts = 0, problem = null where status = 'failed';
  else
    raise exception 'INVALID_ACTION' using errcode = '22023';
  end if;
end;
$$;
revoke all on function public.group_posts_state(), public.control_group_posts(text) from public, anon;
grant execute on function public.group_posts_state(), public.control_group_posts(text) to authenticated;

-- Cada minuto: si falta algo por salir, le avisa a la página para que siga.
create or replace function public.group_posts_tick()
returns void language plpgsql security definer set search_path = ''
as $$
declare
  ping uuid;
begin
  if (select status from public.group_posts where status in ('waiting', 'failed') order by id limit 1) = 'waiting' then
    insert into public.notice_pings default values returning id into ping;
    perform net.http_post(url := 'https://www.winkel.com.do/api/group-posts/run', body := '{}'::jsonb,
      headers := jsonb_build_object('Content-Type', 'application/json', 'X-Winkel-Ping', ping), timeout_milliseconds := 58000);
  end if;
end;
$$;
revoke all on function public.group_posts_tick() from public, anon, authenticated;
select cron.schedule('winkel-publicacion', '* * * * *', 'select public.group_posts_tick()');

commit;
notify pgrst, 'reload schema';
select 'LISTO: publicación en el grupo de WhatsApp' as resultado;
