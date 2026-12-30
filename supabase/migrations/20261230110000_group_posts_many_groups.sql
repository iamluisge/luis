-- Publicación en varios grupos a la vez: cada grupo lleva su propia fila y su propio reloj. Si uno se detiene, los demás siguen.
-- Las fotos salen seguidas; 3 segundos después de la última sale la descripción, y 2 segundos después empieza el próximo producto.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

alter table public.group_posts add column if not exists group_name text not null default 'Winkel Grupo Publicación';

-- Un mensaje escrito a mano puede ir sin fotos, o con fotos y sin texto.
alter table public.group_posts drop constraint if exists group_posts_photos_check;
alter table public.group_posts add constraint group_posts_photos_check check (cardinality(photos) <= 50 and (cardinality(photos) > 0 or body <> ''));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('group-photos', 'group-photos', true, 5242880, array['image/jpeg']) on conflict (id) do nothing;
drop policy if exists "Admins upload group photos" on storage.objects;
create policy "Admins upload group photos" on storage.objects for insert to authenticated
  with check (bucket_id = 'group-photos' and (select public.has_admin_role()) and (storage.foldername(name))[1] = (select auth.uid())::text);

create table if not exists public.group_posts_lanes (
  ticket uuid primary key,
  next_at timestamptz not null default now()
);
alter table public.group_posts_lanes enable row level security;
revoke all on public.group_posts_lanes from public, anon, authenticated, service_role;

create or replace function public.queue_group_posts_many(p_groups jsonb, p_by uuid, p_rows jsonb)
returns integer language plpgsql security definer set search_path = ''
as $$
declare
  added integer;
begin
  if jsonb_array_length(p_groups) not between 1 and 5 then raise exception 'TOO_MANY_GROUPS' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtext('group_posts'));
  -- El mismo producto no se pone dos veces en la fila de un grupo.
  insert into public.group_posts (product_id, name, ticket, group_name, photos, body, queued_by)
  select (line.item ->> 'product')::uuid, line.item ->> 'name', (place.item ->> 'ticket')::uuid, place.item ->> 'name', array(select jsonb_array_elements_text(line.item -> 'photos')), line.item ->> 'body', p_by
  from jsonb_array_elements(p_rows) with ordinality as line (item, spot)
  cross join jsonb_array_elements(p_groups) with ordinality as place (item, spot)
  where not exists (select 1 from public.group_posts open where open.status in ('waiting', 'failed') and open.ticket = (place.item ->> 'ticket')::uuid and open.product_id = (line.item ->> 'product')::uuid)
  order by line.spot, place.spot;
  get diagnostics added = row_count;
  return added;
end;
$$;
revoke all on function public.queue_group_posts_many(jsonb, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.queue_group_posts_many(jsonb, uuid, jsonb) to service_role;

-- Lo próximo que toca en cualquiera de los grupos. En un mismo grupo nada se adelanta: mientras algo esté saliendo o el anterior haya fallado, ese grupo espera.
create or replace function public.claim_group_step()
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  post public.group_posts;
begin
  perform pg_advisory_xact_lock(hashtext('group_posts'));
  -- Se quedó a medias: no se sabe si salió, y no se repite solo.
  update public.group_posts set status = 'failed', problem = 'unknown', claimed_at = null where status = 'waiting' and claimed_at < now() - interval '2 minutes';
  select first.* into post from (
    select distinct on (ticket) * from public.group_posts where status in ('waiting', 'failed') order by ticket, id
  ) first
  left join public.group_posts_lanes lane on lane.ticket = first.ticket
  where first.status = 'waiting' and first.claimed_at is null and coalesce(lane.next_at, '-infinity') <= now()
  order by lane.next_at nulls first, first.id limit 1;
  if post.id is null then
    return jsonb_build_object('state', case when exists (
      select 1 from (select distinct on (ticket) status from public.group_posts where status in ('waiting', 'failed') order by ticket, id) first where first.status = 'waiting'
    ) then 'busy' else 'empty' end);
  end if;
  update public.group_posts set claimed_at = now(), attempts = attempts + 1 where id = post.id;
  return jsonb_build_object('state', 'send', 'id', post.id, 'ticket', post.ticket, 'photo', post.photos[post.step + 1], 'photos', to_jsonb(post.photos[post.step + 1 : post.step + 5]), 'body', post.body, 'after', post.last_message);
end;
$$;

-- "sent": salió. "retry": todavía no se pudo, y se intenta en 10 segundos. Con cualquier otra cosa ese grupo se detiene y dice por qué.
create or replace function public.finish_group_step(p_id bigint, p_result text, p_message text default null)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  post public.group_posts;
  total integer;
  pause interval;
begin
  perform pg_advisory_xact_lock(hashtext('group_posts'));
  select * into post from public.group_posts where id = p_id and claimed_at is not null for update;
  if post.id is null then return; end if;
  -- El paso con que termina: el texto, o la última foto si no lleva texto.
  total := cardinality(post.photos) - case when post.body = '' then 1 else 0 end;
  if p_result = 'sent' then
    update public.group_posts set step = step + 1, attempts = 0, problem = null, claimed_at = null, last_message = coalesce(p_message, last_message),
      -- Si se detuvo mientras salía, se queda detenido.
      status = case when status = 'waiting' and step = total then 'sent' else status end,
      done_at = case when step = total then now() else done_at end
    where id = p_id;
    pause := case when post.step = total then interval '2 seconds' when post.step + 1 < cardinality(post.photos) then interval '0' else interval '3 seconds' end;
  elsif p_result = 'retry' and post.attempts < 15 then
    update public.group_posts set claimed_at = null where id = p_id;
    pause := interval '10 seconds';
  else
    update public.group_posts set claimed_at = null, problem = case when p_result = 'retry' then 'unconfirmed' else p_result end,
      status = case when status = 'waiting' then 'failed' else status end where id = p_id;
    return;
  end if;
  insert into public.group_posts_lanes (ticket, next_at) values (post.ticket, now() + pause) on conflict (ticket) do update set next_at = excluded.next_at;
end;
$$;

create or replace function public.group_posts_state()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin']);
  return jsonb_build_object(
    'posts', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'product', product_id, 'ticket', ticket, 'group', group_name, 'name', name, 'status', status, 'step', step, 'photos', cardinality(photos), 'problem', problem) order by id), '[]')
      from public.group_posts where status in ('waiting', 'failed') or (status = 'sent' and done_at > now() - interval '12 hours')),
    'posted', (select coalesce(jsonb_object_agg(product_id, last), '{}') from (
      select product_id, max(done_at) as last from public.group_posts where status = 'sent' and product_id is not null group by product_id) latest));
end;
$$;

-- "again": manda otra vez lo que falló. "skip": eso ya salió, sigue con lo próximo. "stop": no sale nada más. Sin grupo, vale para todos.
drop function if exists public.control_group_posts(text);
create or replace function public.control_group_posts(p_action text, p_ticket uuid default null)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin']);
  perform pg_advisory_xact_lock(hashtext('group_posts'));
  if p_action = 'stop' then
    update public.group_posts set status = 'cancelled', done_at = now() where status in ('waiting', 'failed') and (p_ticket is null or ticket = p_ticket);
  elsif p_action = 'skip' then
    update public.group_posts set step = step + 1, attempts = 0, problem = null, last_message = null,
      status = case when step >= cardinality(photos) - case when body = '' then 1 else 0 end then 'sent' else 'waiting' end,
      done_at = case when step >= cardinality(photos) - case when body = '' then 1 else 0 end then now() end where status = 'failed' and (p_ticket is null or ticket = p_ticket);
  elsif p_action = 'again' then
    update public.group_posts set status = 'waiting', attempts = 0, problem = null where status = 'failed' and (p_ticket is null or ticket = p_ticket);
  else
    raise exception 'INVALID_ACTION' using errcode = '22023';
  end if;
end;
$$;
revoke all on function public.control_group_posts(text, uuid) from public, anon;
grant execute on function public.control_group_posts(text, uuid) to authenticated;

-- Cada minuto: si en algún grupo falta algo por salir, le avisa a la página para que siga.
create or replace function public.group_posts_tick()
returns void language plpgsql security definer set search_path = ''
as $$
declare
  ping uuid;
begin
  if exists (select 1 from (select distinct on (ticket) status from public.group_posts where status in ('waiting', 'failed') order by ticket, id) first where first.status = 'waiting') then
    insert into public.notice_pings default values returning id into ping;
    perform net.http_post(url := 'https://www.winkel.com.do/api/group-posts/run', body := '{}'::jsonb,
      headers := jsonb_build_object('Content-Type', 'application/json', 'X-Winkel-Ping', ping), timeout_milliseconds := 58000);
  end if;
end;
$$;

commit;
notify pgrst, 'reload schema';
select 'LISTO: publicación en varios grupos a la vez' as resultado;
