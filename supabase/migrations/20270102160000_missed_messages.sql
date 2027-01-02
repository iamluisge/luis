-- 1) Winky recoge los mensajes de WhatsApp que se quedaron sin contestar porque algo falló cuando llegaron.
-- 2) Quien recibió el recordatorio y no termina su registro en 3 días se borra, y tiene que registrarse desde cero.
-- Va después de 20270102150000_unfinished_accounts.sql. Se puede repetir sin problema.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

-- De estos chats [{id, at}], los que tienen un mensaje sin atender. "at" es la hora del último mensaje del cliente.
create or replace function public.assistant_missed(p_chats jsonb)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(line.id), '[]')
  from jsonb_to_recordset(p_chats) line(id text, at timestamptz)
  left join public.assistant_chats chat on chat.ticket_id = line.id
  where exists (select 1 from public.assistant_settings where mode <> 'off')
    -- WhaTicket anota la llegada hasta un segundo después de la hora del mensaje.
    and (chat.handled_at is null or chat.handled_at < line.at - interval '2 seconds')
    and (chat.busy_until is null or chat.busy_until < now())
    -- Si se acaba de intentar, se esperan unos minutos.
    and (chat.last_event_at is null or chat.last_event_at < now() - interval '3 minutes' or chat.last_event_at < line.at - interval '5 seconds');
$$;
revoke all on function public.assistant_missed(jsonb) from public, anon, authenticated;
grant execute on function public.assistant_missed(jsonb) to service_role;

create or replace function public.assistant_missed_tick()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  ping uuid;
begin
  if not exists (select 1 from public.assistant_settings where mode <> 'off') then
    return;
  end if;
  insert into public.notice_pings default values returning id into ping;
  perform net.http_post(url := 'https://www.winkel.com.do/api/assistant-missed', body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'X-Winkel-Ping', ping), timeout_milliseconds := 20000);
end;
$$;
revoke all on function public.assistant_missed_tick() from public, anon, authenticated;
select cron.schedule('winkel-mensajes-sin-atender', '*/2 * * * *', 'select public.assistant_missed_tick()');

-- Los 3 días se cuentan desde el primer recordatorio que salió: mandar otro no los alarga.
alter table public.email_reminders add column if not exists first_at timestamptz;
update public.email_reminders set first_at = sent_at where first_at is null;
alter table public.email_reminders alter column first_at set default now(), alter column first_at set not null;

create or replace function public.delete_unfinished_accounts()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  account uuid;
  removed integer := 0;
begin
  for account in
    select person.id
    from public.profiles person
    join auth.users login on login.id = person.id
    left join public.email_reminders mailed on mailed.profile_id = person.id
    left join lateral (
      select min(line.done_at) as first_at from public.whatsapp_queue line
      where line.profile_id = person.id and line.kind = 'unconfirmed' and line.status = 'sent'
    ) told on true
    where person.role = 'customer' and login.invited_at is null
      -- Todavía le falta algo, y no tiene ficha de cliente: nunca se borra a quien ya compró.
      and (login.email_confirmed_at is null or person.phone_verified_at is null)
      and not exists (select 1 from public.customers buyer where buyer.profile_id = person.id)
      and least(told.first_at, mailed.first_at) < now() - interval '3 days'
  loop
    -- Si una no se puede borrar, las demás sí.
    begin
      delete from auth.users where id = account;
      removed := removed + 1;
    exception when others then
      raise warning 'No se pudo borrar la cuenta sin terminar %: %', account, sqlerrm;
    end;
  end loop;
  return removed;
end;
$$;
revoke all on function public.delete_unfinished_accounts() from public, anon, authenticated;
select cron.schedule('winkel-registros-sin-terminar', '25 * * * *', 'select public.delete_unfinished_accounts()');

commit;
notify pgrst, 'reload schema';
select 'LISTO: Winky recoge los mensajes sin contestar, y los registros sin terminar se borran a los 3 días del aviso' as resultado;
