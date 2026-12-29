-- Los avisos a clientes elegidos salen de uno en uno, cada 2 minutos, a un cliente distinto. Se puede repetir sin problema.
-- Las ubicaciones que pide el delivery siguen como estaban: 5 cada 5 minutos, porque ya está por salir.
begin;

-- La fila se mira al empezar cada minuto: con 10 segundos de margen, el turno de los 2 minutos no se pasa al siguiente.
create or replace function public.whatsapp_queue_turn(p_kind text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select public.whatsapp_queue_room() > 0
    and (p_kind = 'location' or not exists (select 1 from public.whatsapp_queue where claimed_at > now() - interval '110 seconds'))
$$;
revoke all on function public.whatsapp_queue_turn(text) from public, anon, authenticated;

create or replace function public.claim_whatsapp_queue()
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  claimed jsonb;
  reminders boolean;
  locations boolean;
begin
  perform pg_advisory_xact_lock(hashtext('whatsapp_queue'));
  -- Se quedó a medias: no se sabe si salió, y no se repite.
  update public.whatsapp_queue set status = 'failed', done_at = now() where status = 'sending' and claimed_at < now() - interval '2 minutes';
  -- El apartado ya se finalizó o se anuló, o la ruta era de ayer.
  update public.whatsapp_queue waiting set status = 'cancelled', done_at = now()
  where waiting.status = 'waiting' and (
    (waiting.kind <> 'location' and waiting.order_id is not null and not exists (select 1 from public.customer_orders placed where placed.id = waiting.order_id and placed.status = 'reserved'))
    or (waiting.kind in ('route', 'location') and (waiting.created_at at time zone 'America/Santo_Domingo')::date <> public.store_day()));
  reminders := public.whatsapp_queue_turn('due');
  locations := public.whatsapp_queue_turn('location');
  with next as (
    -- Uno solo. Las ubicaciones van primero: el delivery ya está por salir.
    select id from public.whatsapp_queue where status = 'waiting' and send_after <= now() and case when kind = 'location' then locations else reminders end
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

create or replace function public.whatsapp_queue_tick()
returns void language plpgsql security definer set search_path = ''
as $$
declare
  ping uuid;
begin
  delete from public.whatsapp_queue where created_at < now() - interval '30 days';
  if exists (select 1 from public.whatsapp_queue where status = 'waiting' and send_after <= now() and public.whatsapp_queue_turn(kind)) then
    insert into public.notice_pings default values returning id into ping;
    perform net.http_post(url := 'https://www.winkel.com.do/api/whatsapp-queue', body := '{}'::jsonb,
      headers := jsonb_build_object('Content-Type', 'application/json', 'X-Winkel-Ping', ping), timeout_milliseconds := 55000);
  end if;
end;
$$;
revoke all on function public.whatsapp_queue_tick() from public, anon, authenticated;

commit;
select 'LISTO: los avisos por WhatsApp salen uno cada 2 minutos' as resultado;
