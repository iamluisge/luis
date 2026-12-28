-- Winkel: mensaje a los clientes del sistema anterior que dejaron de comprar. Uno cada 2 minutos y 24 segundos: 25 por hora.
-- Va después de 20261228140000_limit_for_everyone.sql. Se puede repetir sin problema: no borra la lista ni lo enviado.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

create table if not exists public.win_back (
  id bigint generated always as identity primary key,
  -- A cada teléfono se le escribe una sola vez, aunque la lista se cargue de nuevo.
  phone text not null unique check (phone ~ '^[0-9]{10}$'),
  name text not null default '',
  last_bought date not null,
  status text not null default 'waiting' check (status in ('waiting', 'sending', 'sent', 'failed', 'skipped')),
  claimed_at timestamptz,
  done_at timestamptz
);
create index if not exists win_back_waiting on public.win_back (last_bought desc, id) where status = 'waiting';
create table if not exists public.win_back_settings (
  id boolean primary key default true check (id),
  is_on boolean not null default false,
  link text not null default '',
  from_hour integer not null default 9 check (from_hour between 7 and 20),
  to_hour integer not null default 19 check (to_hour between 8 and 21),
  sundays boolean not null default false,
  next_at timestamptz not null default now(),
  failures integer not null default 0,
  stopped_by_failures boolean not null default false,
  check (to_hour > from_hour)
);
insert into public.win_back_settings default values on conflict do nothing;
alter table public.win_back enable row level security;
alter table public.win_back_settings enable row level security;
revoke all on public.win_back, public.win_back_settings from public, anon, authenticated, service_role;

create or replace function public.win_back_state()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  perform public.require_owner();
  return (select jsonb_build_object('is_on', settings.is_on, 'link', settings.link, 'from_hour', settings.from_hour, 'to_hour', settings.to_hour,
      'sundays', settings.sundays, 'stopped_by_failures', settings.stopped_by_failures)
    || (select jsonb_build_object('total', count(*), 'waiting', count(*) filter (where status = 'waiting'), 'sent', count(*) filter (where status = 'sent'),
        'failed', count(*) filter (where status = 'failed'), 'skipped', count(*) filter (where status = 'skipped'),
        'last_sent', max(done_at) filter (where status = 'sent')) from public.win_back)
    from public.win_back_settings settings where settings.id);
end;
$$;

create or replace function public.win_back_import(p_rows jsonb)
returns integer language plpgsql security definer set search_path = ''
as $$
declare
  added integer;
begin
  perform public.require_owner();
  insert into public.win_back (phone, name, last_bought)
  select line.phone, left(trim(coalesce(line.name, '')), 40), line.last_bought
  from jsonb_to_recordset(p_rows) as line (phone text, name text, last_bought date)
  where line.phone ~ '^(809|829|849)[0-9]{7}$' and line.last_bought is not null
  on conflict do nothing;
  get diagnostics added = row_count;
  return added;
end;
$$;

create or replace function public.win_back_set(p_on boolean, p_link text, p_from integer, p_to integer, p_sundays boolean)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform public.require_owner();
  if p_on and p_link !~ '^https://(chat\.whatsapp\.com|(www\.)?whatsapp\.com/channel)/[A-Za-z0-9]+$' then
    raise exception 'INVALID_LINK' using errcode = '22023';
  end if;
  update public.win_back_settings set is_on = p_on, link = p_link, from_hour = p_from, to_hour = p_to, sundays = p_sundays,
    failures = case when p_on then 0 else failures end, stopped_by_failures = case when p_on then false else stopped_by_failures end where id;
end;
$$;
revoke all on function public.win_back_state(), public.win_back_import(jsonb), public.win_back_set(boolean, text, integer, integer, boolean) from public, anon;
grant execute on function public.win_back_state(), public.win_back_import(jsonb), public.win_back_set(boolean, text, integer, integer, boolean) to authenticated;

-- Si ya toca otro: encendido, dentro del horario y pasado su tiempo.
create or replace function public.win_back_due()
returns boolean language sql stable security definer set search_path = ''
as $$
  select settings.is_on and settings.next_at <= now()
    and extract(hour from now() at time zone 'America/Santo_Domingo') >= settings.from_hour
    and extract(hour from now() at time zone 'America/Santo_Domingo') < settings.to_hour
    and (settings.sundays or extract(isodow from now() at time zone 'America/Santo_Domingo') < 7)
  from public.win_back_settings settings where settings.id
$$;
revoke all on function public.win_back_due() from public, anon, authenticated;

create or replace function public.claim_win_back()
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  line public.win_back;
begin
  perform pg_advisory_xact_lock(hashtext('win_back'));
  -- Se quedó a medias: no se sabe si salió, y no se repite.
  update public.win_back set status = 'failed', done_at = now() where status = 'sending' and claimed_at < now() - interval '2 minutes';
  if not public.win_back_due() then return null; end if;
  -- Ya volvió a comprar o tiene un apartado en el sistema nuevo: no se le reclama.
  update public.win_back old set status = 'skipped', done_at = now()
  where old.status = 'waiting' and exists (
    select 1 from public.customers buyer join public.customer_orders placed on placed.customer_id = buyer.id
    where buyer.phone = old.phone and placed.status not in ('cancelled', 'voided', 'expired'));
  update public.win_back set status = 'sending', claimed_at = now()
  where id = (select id from public.win_back where status = 'waiting' order by last_bought desc, id limit 1) returning * into line;
  if line.id is null then
    update public.win_back_settings set is_on = false where id;
    return null;
  end if;
  -- La cuenta sigue desde la hora que le tocaba: así salen 25 por hora aunque se revise una vez por minuto.
  update public.win_back_settings set next_at = greatest(next_at, now() - interval '1 minute') + interval '144 seconds' where id;
  return jsonb_build_object('id', line.id, 'phone', line.phone, 'name', line.name, 'link', (select link from public.win_back_settings where id));
end;
$$;

-- Cinco fallos seguidos lo apagan: puede ser que WhatsApp se desconectó.
create or replace function public.finish_win_back(p_id bigint, p_sent boolean)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  update public.win_back set status = case when p_sent then 'sent' else 'failed' end, done_at = now() where id = p_id and status = 'sending';
  if not found then return; end if;
  update public.win_back_settings set failures = case when p_sent then 0 else failures + 1 end,
    is_on = is_on and (p_sent or failures < 4), stopped_by_failures = stopped_by_failures or (not p_sent and failures >= 4) where id;
end;
$$;

revoke all on function public.claim_win_back(), public.finish_win_back(bigint, boolean) from public, anon, authenticated;
grant execute on function public.claim_win_back(), public.finish_win_back(bigint, boolean) to service_role;

create or replace function public.win_back_tick()
returns void language plpgsql security definer set search_path = ''
as $$
declare
  ping uuid;
begin
  if public.win_back_due() and exists (select 1 from public.win_back where status = 'waiting') then
    insert into public.notice_pings default values returning id into ping;
    perform net.http_post(url := 'https://www.winkel.com.do/api/win-back', body := '{}'::jsonb,
      headers := jsonb_build_object('Content-Type', 'application/json', 'X-Winkel-Ping', ping), timeout_milliseconds := 55000);
  end if;
end;
$$;
revoke all on function public.win_back_tick() from public, anon, authenticated;
select cron.schedule('winkel-clientes-anteriores', '* * * * *', 'select public.win_back_tick()');

notify pgrst, 'reload schema';
commit;
select 'LISTO: mensajes a los clientes anteriores (apagado hasta que lo enciendas)' as resultado;
