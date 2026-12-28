-- Los avisos por WhatsApp salen de uno en uno: el siguiente espera a que salga el anterior. Cada 5, se espera
-- 5 minutos desde que salió el último, para que WhatsApp no bloquee el número.
-- La cola vive en la base de datos: sigue saliendo aunque la vendedora cierre la página.
create table if not exists public.whatsapp_queue (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('due', 'route', 'inactive', 'price', 'location')),
  order_id uuid references public.customer_orders (id) on delete cascade,
  customer_id uuid references public.customers (id) on delete cascade,
  phone text not null,
  name text not null,
  body text not null,
  variables jsonb not null default '[]',
  queued_by uuid,
  status text not null default 'waiting' check (status in ('waiting', 'sending', 'sent', 'failed', 'cancelled')),
  attempts integer not null default 0,
  created_at timestamptz not null default now(),
  send_after timestamptz not null default now(),
  claimed_at timestamptz,
  done_at timestamptz
);
create unique index if not exists whatsapp_queue_open_order on public.whatsapp_queue (kind, order_id) where status in ('waiting', 'sending');
create unique index if not exists whatsapp_queue_open_customer on public.whatsapp_queue (kind, customer_id) where status in ('waiting', 'sending') and order_id is null;
create index if not exists whatsapp_queue_claimed on public.whatsapp_queue (claimed_at);
alter table public.whatsapp_queue enable row level security;
revoke all on public.whatsapp_queue from public, anon, authenticated, service_role;

-- Cuántos caben en el grupo de ahora. Si pasaron 5 minutos desde el último, empieza otro grupo de 5.
-- Cero mientras haya uno saliendo, o si el anterior acaba de salir.
create or replace function public.whatsapp_queue_room()
returns integer language sql stable security definer set search_path = ''
as $$
  with tried as (
    select status, coalesce(done_at, claimed_at) as at from public.whatsapp_queue where claimed_at > now() - interval '1 hour'
  ), latest as (select max(at) as at from tried)
  select case
    when exists (select 1 from tried where status = 'sending' and at > now() - interval '2 minutes') or latest.at > now() - interval '6 seconds' then 0
    when latest.at is null or latest.at <= now() - interval '5 minutes' then 5
    else greatest(5 - (select count(*) from tried where tried.at > latest.at - interval '5 minutes'), 0)
  end::integer from latest
$$;
revoke all on function public.whatsapp_queue_room() from public, anon, authenticated;

create or replace function public.queue_whatsapp(p_rows jsonb)
returns integer language plpgsql security definer set search_path = ''
as $$
declare
  added integer;
begin
  insert into public.whatsapp_queue (kind, order_id, customer_id, phone, name, body, variables, queued_by)
  select line.kind, line.order_id, line.customer_id, line.phone, line.name, line.body, coalesce(line.variables, '[]'), line.queued_by
  from jsonb_to_recordset(p_rows) as line (kind text, order_id uuid, customer_id uuid, phone text, name text, body text, variables jsonb, queued_by uuid)
  on conflict do nothing;
  get diagnostics added = row_count;
  return added;
end;
$$;
revoke all on function public.queue_whatsapp(jsonb) from public, anon, authenticated;
grant execute on function public.queue_whatsapp(jsonb) to service_role;

create or replace function public.claim_whatsapp_queue()
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  claimed jsonb;
begin
  perform pg_advisory_xact_lock(hashtext('whatsapp_queue'));
  -- Se quedó a medias: no se sabe si salió, y no se repite.
  update public.whatsapp_queue set status = 'failed', done_at = now() where status = 'sending' and claimed_at < now() - interval '2 minutes';
  -- El apartado ya se finalizó o se anuló, o la ruta era de ayer.
  update public.whatsapp_queue waiting set status = 'cancelled', done_at = now()
  where waiting.status = 'waiting' and (
    (waiting.kind <> 'location' and waiting.order_id is not null and not exists (select 1 from public.customer_orders placed where placed.id = waiting.order_id and placed.status = 'reserved'))
    or (waiting.kind in ('route', 'location') and (waiting.created_at at time zone 'America/Santo_Domingo')::date <> public.store_day()));
  with next as (
    -- Uno solo. Las ubicaciones van primero: el delivery ya está por salir.
    select id from public.whatsapp_queue where status = 'waiting' and send_after <= now() and public.whatsapp_queue_room() > 0
    order by (kind = 'location') desc, id limit 1 for update skip locked
  ), taken as (
    update public.whatsapp_queue line set status = 'sending', claimed_at = now(), attempts = line.attempts + 1
    from next where next.id = line.id
    returning line.id, line.kind, line.phone, line.name, line.body, line.variables
  )
  select coalesce(jsonb_agg(to_jsonb(taken) order by taken.id), '[]') into claimed from taken;
  return claimed;
end;
$$;
revoke all on function public.claim_whatsapp_queue() from public, anon, authenticated;
grant execute on function public.claim_whatsapp_queue() to service_role;

-- "Avisado" solo se anota cuando salió; si no se pudo, el cliente queda otra vez sin avisar.
create or replace function public.mark_whatsapp_line(p_line public.whatsapp_queue, p_sent boolean)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if p_line.kind = 'inactive' then
    update public.customers set inactivity_whatsapp_at = case when p_sent then now() end where id = p_line.customer_id;
  else
    update public.customer_orders set
      location_requested_at = case when p_line.kind = 'location' then case when p_sent then now() end else location_requested_at end,
      due_contacted_at = case when p_line.kind = 'due' then case when p_sent then now() end else due_contacted_at end,
      route_contacted_on = case when p_line.kind = 'route' then case when p_sent then public.store_day() end else route_contacted_on end
    where id = p_line.order_id;
  end if;
end;
$$;
revoke all on function public.mark_whatsapp_line(public.whatsapp_queue, boolean) from public, anon, authenticated;

-- "sent": salió. "retry": WhaTicket lo rechazó, se intenta hasta 3 veces. "unknown": no contestó, y no se repite solo.
create or replace function public.finish_whatsapp(p_id bigint, p_result text)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  line public.whatsapp_queue;
begin
  update public.whatsapp_queue set
    status = case when p_result = 'sent' then 'sent' when p_result = 'retry' and attempts < 3 then 'waiting' else 'failed' end,
    send_after = case when p_result = 'retry' then now() + interval '5 minutes' else send_after end,
    done_at = case when p_result = 'retry' and attempts < 3 then null else now() end
  where id = p_id and status = 'sending' returning * into line;
  if line.status = 'sent' then perform public.mark_whatsapp_line(line, true);
  elsif line.status = 'failed' then perform public.mark_whatsapp_line(line, false);
  end if;
end;
$$;
revoke all on function public.finish_whatsapp(bigint, text) from public, anon, authenticated;
grant execute on function public.finish_whatsapp(bigint, text) to service_role;

-- Lo que ve la vendedora: cómo va el aviso de cada apartado de hoy.
create or replace function public.whatsapp_queue_state()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin', 'seller']);
  return jsonb_build_object(
    'ahead', (select count(*) from public.whatsapp_queue where status = 'waiting'),
    'lines', (select coalesce(jsonb_agg(to_jsonb(latest)), '[]') from (
      select distinct on (kind, order_id) kind, order_id, status, done_at from public.whatsapp_queue
      where order_id is not null and created_at > now() - interval '18 hours' and status <> 'cancelled'
      order by kind, order_id, id desc) latest));
end;
$$;
revoke all on function public.whatsapp_queue_state() from public, anon;
grant execute on function public.whatsapp_queue_state() to authenticated;

-- Detiene los que faltan por salir. Una vendedora, solo los que ella mandó.
create or replace function public.stop_whatsapp_queue(p_kind text)
returns integer language plpgsql security definer set search_path = ''
as $$
declare
  line public.whatsapp_queue;
  stopped integer := 0;
begin
  perform public.require_order_staff(array['admin', 'seller']);
  for line in
    update public.whatsapp_queue set status = 'cancelled', done_at = now()
    where status = 'waiting' and kind = p_kind
      and (queued_by = auth.uid() or exists (select 1 from public.profiles where id = auth.uid() and role = 'admin'))
    returning *
  loop
    perform public.mark_whatsapp_line(line, false);
    stopped := stopped + 1;
  end loop;
  return stopped;
end;
$$;
revoke all on function public.stop_whatsapp_queue(text) from public, anon;
grant execute on function public.stop_whatsapp_queue(text) to authenticated;

-- Cada minuto: si hay alguien esperando y ya toca, le avisa a la página para que mande el próximo grupo.
create or replace function public.whatsapp_queue_tick()
returns void language plpgsql security definer set search_path = ''
as $$
declare
  ping uuid;
begin
  delete from public.whatsapp_queue where created_at < now() - interval '30 days';
  if public.whatsapp_queue_room() > 0 and exists (select 1 from public.whatsapp_queue where status = 'waiting' and send_after <= now()) then
    insert into public.notice_pings default values returning id into ping;
    perform net.http_post(url := 'https://www.winkel.com.do/api/whatsapp-queue', body := '{}'::jsonb,
      headers := jsonb_build_object('Content-Type', 'application/json', 'X-Winkel-Ping', ping), timeout_milliseconds := 55000);
  end if;
end;
$$;
revoke all on function public.whatsapp_queue_tick() from public, anon, authenticated;
select cron.schedule('winkel-cola-whatsapp', '* * * * *', 'select public.whatsapp_queue_tick()');

-- El saldo de OpenAI: OpenAI no lo dice, así que se guarda lo que el dueño recargó y se le resta lo gastado desde entonces.
create table if not exists public.ai_balance (
  id boolean primary key default true check (id),
  amount numeric not null check (amount >= 0),
  -- El día (hora UTC) y lo que ya iba gastado ese día cuando se anotó.
  since date not null,
  spent_before numeric not null default 0,
  saved_at timestamptz not null default now(),
  left_amount numeric not null,
  checked_at timestamptz not null default now()
);
alter table public.ai_balance enable row level security;
revoke all on public.ai_balance from public, anon, authenticated;
grant select, insert, update on public.ai_balance to service_role;

-- Los avisos de productos que volvieron también van de 5 en 5, con 5 minutos entre grupos.
do $$
declare
  definition text := pg_get_functiondef('public.claim_stock_whatsapp()'::regprocedure);
begin
  if definition not like '%interval ''5 minutes''%' then
    definition := replace(definition, 'limit 10', 'limit 5');
    definition := replace(definition, 'settings.mode = ''off'' then', 'settings.mode = ''off'' or exists (select 1 from public.stock_alerts where whatsapp_at > now() - interval ''5 minutes'') then');
    if definition not like '%limit 5%' or definition not like '%interval ''5 minutes''%' then raise exception 'claim_stock_whatsapp cambió: hay que revisarla'; end if;
    execute definition;
  end if;
end;
$$;

notify pgrst, 'reload schema';
