-- El recordatorio de confirmar el correo sale uno cada 5 segundos. Los demás avisos siguen con su ritmo, y estos no les quitan turno.
-- Va después de 20270102130000_unconfirmed_accounts.sql. Se puede repetir sin problema.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

create or replace function public.whatsapp_queue_room()
returns integer language sql stable security definer set search_path = ''
as $$
  with tried as (
    select kind, status, coalesce(done_at, claimed_at) as at from public.whatsapp_queue where claimed_at > now() - interval '1 hour'
  ), latest as (select max(at) as at from tried where kind <> 'unconfirmed')
  select case
    when exists (select 1 from tried where status = 'sending' and at > now() - interval '2 minutes') or latest.at > now() - interval '6 seconds' then 0
    when latest.at is null or latest.at <= now() - interval '5 minutes' then 5
    else greatest(5 - (select count(*) from tried where kind <> 'unconfirmed' and tried.at > latest.at - interval '5 minutes'), 0)
  end::integer from latest
$$;

create or replace function public.whatsapp_queue_turn(p_kind text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select case when p_kind = 'unconfirmed' then
    not exists (select 1 from public.whatsapp_queue where claimed_at > now() - interval '2 minutes'
      and (status = 'sending' or kind = 'unconfirmed' and coalesce(done_at, claimed_at) > now() - interval '4 seconds'))
  else public.whatsapp_queue_room() > 0
    and (p_kind = 'location' or not exists (select 1 from public.whatsapp_queue where claimed_at > now() - interval '110 seconds' and kind <> 'unconfirmed'))
  end
$$;

do $$
declare
  definition text := pg_get_functiondef('public.claim_whatsapp_queue()'::regprocedure);
  before constant text := 'case when kind = ''location'' then locations else reminders end';
begin
  if definition not like '%whatsapp_queue_turn(''unconfirmed'')%' then
    if position(before in definition) = 0 then raise exception 'claim_whatsapp_queue cambió: hay que revisarla'; end if;
    execute replace(definition, before, 'case kind when ''location'' then locations when ''unconfirmed'' then public.whatsapp_queue_turn(''unconfirmed'') else reminders end');
  end if;
end;
$$;

revoke all on function public.whatsapp_queue_room(), public.whatsapp_queue_turn(text), public.whatsapp_queue_tick() from public, anon, authenticated;
-- Al acabarse el tiempo de un envío, la página pide que siga enseguida.
grant execute on function public.whatsapp_queue_tick() to service_role;

commit;
notify pgrst, 'reload schema';
select 'LISTO: el recordatorio del correo sale uno cada 5 segundos' as resultado;
