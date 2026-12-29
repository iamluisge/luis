-- Winkel: el WhatsApp de los empleados se confirma con un código, y a cada uno se le avisa por ahí
-- cinco minutos antes de que termine su hora de almuerzo.
-- Va después de 20261229240000_new_year.sql. Se puede repetir sin problema.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

-- Vacío: ese número todavía no se ha confirmado.
alter table public.profiles add column if not exists whatsapp_verified_at timestamptz;

create table if not exists public.staff_whatsapp_codes (
  id uuid primary key default gen_random_uuid(),
  -- Quien lo pidió: el mismo empleado, o el administrador que lo registra.
  asked_by uuid not null references public.profiles(id) on delete cascade,
  phone text not null check (phone ~ '^[0-9]{10}$'),
  code text not null check (code ~ '^[0-9]{6}$'),
  created_at timestamptz not null default now(),
  sent_at timestamptz not null default now(),
  sends integer not null default 1,
  tries integer not null default 0,
  passed_at timestamptz
);
create index if not exists staff_whatsapp_codes_phone on public.staff_whatsapp_codes (phone, created_at);
alter table public.staff_whatsapp_codes enable row level security;
revoke all on public.staff_whatsapp_codes from public, anon, authenticated;

create or replace function public.ten_digits(p_phone text)
returns text
language sql
immutable
set search_path = ''
as $$
  select substring(regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g') from '^1?([2-9][0-9]{9})$');
$$;

-- Lo llama el servidor con la cuenta ya comprobada. "code" nunca le llega a la página: solo viaja por WhatsApp.
create or replace function public.start_staff_whatsapp(p_actor uuid, p_account uuid, p_phone text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  wanted constant text := public.ten_digits(p_phone);
  actor public.profiles;
  target uuid;
  opened public.staff_whatsapp_codes;
begin
  select * into actor from public.profiles where id = p_actor and role <> 'customer';
  if actor.id is null then
    return jsonb_build_object('state', 'denied');
  end if;
  -- Solo la administración registra el número de otra persona.
  target := case when actor.role = 'admin' then p_account else actor.id end;
  if wanted is null then
    return jsonb_build_object('state', 'phone');
  end if;
  if exists (select 1 from public.profiles where whatsapp = wanted and whatsapp_verified_at is not null and role <> 'customer' and id is distinct from target) then
    return jsonb_build_object('state', 'taken');
  end if;
  perform pg_advisory_xact_lock(hashtext('staff_whatsapp_codes'));
  delete from public.staff_whatsapp_codes where created_at < now() - interval '30 days';
  select * into opened from public.staff_whatsapp_codes
  where asked_by = p_actor and phone = wanted and passed_at is null and tries < 5 and created_at > now() - interval '15 minutes'
  order by created_at desc limit 1;
  if opened.id is not null and opened.sent_at > now() - interval '55 seconds' then
    return jsonb_build_object('state', 'sent', 'id', opened.id, 'wait', ceil(60 - extract(epoch from now() - opened.sent_at)));
  end if;
  if (select coalesce(sum(sends), 0) from public.staff_whatsapp_codes where phone = wanted and created_at > now() - interval '1 day') >= 6
    or (select coalesce(sum(sends), 0) from public.staff_whatsapp_codes where asked_by = p_actor and created_at > now() - interval '1 day') >= 30 then
    return jsonb_build_object('state', 'many');
  end if;
  if opened.id is null then
    insert into public.staff_whatsapp_codes (asked_by, phone, code)
    values (p_actor, wanted, lpad((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint % 1000000)::text, 6, '0')) returning * into opened;
  else
    update public.staff_whatsapp_codes set sent_at = now(), sends = sends + 1 where id = opened.id returning * into opened;
  end if;
  return jsonb_build_object('state', 'sent', 'id', opened.id, 'wait', 60, 'code', opened.code, 'phone', wanted);
end;
$$;

-- Comprueba el código que se escribió. "p_mine": es el número de quien lo escribe, y queda guardado de una vez.
create or replace function public.confirm_staff_whatsapp(p_id uuid, p_code text, p_mine boolean)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  me constant uuid := (select auth.uid());
  opened public.staff_whatsapp_codes;
begin
  if not exists (select 1 from public.profiles where id = me and role <> 'customer') then
    raise exception 'STAFF_REQUIRED' using errcode = '42501';
  end if;
  select * into opened from public.staff_whatsapp_codes where id = p_id and asked_by = me for update;
  if opened.id is null or opened.tries >= 5 or opened.created_at < now() - interval '20 minutes' then
    return 'expired';
  end if;
  if p_code is distinct from opened.code then
    update public.staff_whatsapp_codes set tries = tries + 1 where id = p_id;
    return case when opened.tries >= 4 then 'expired' else 'wrong' end;
  end if;
  update public.staff_whatsapp_codes set passed_at = coalesce(passed_at, now()) where id = p_id;
  if p_mine then
    update public.profiles set whatsapp = opened.phone, whatsapp_verified_at = now() where id = me;
  end if;
  return 'passed';
end;
$$;

-- La administración guarda el número de un empleado. Queda confirmado si ella escribió bien el código en la última hora;
-- si no, el sistema se lo pide al empleado cuando entre.
create or replace function public.admin_set_staff_whatsapp(p_account uuid, p_whatsapp text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me constant uuid := (select auth.uid());
  digits constant text := public.ten_digits(p_whatsapp);
  passed boolean;
begin
  if me is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  -- La cuenta del administrador principal solo la cambia él.
  if exists (select 1 from public.profiles where id = p_account and is_owner and id <> me) then
    raise exception 'OWNER_ONLY' using errcode = '42501';
  end if;
  -- Es obligatorio para todos los empleados; solo el administrador principal puede dejar el suyo vacío.
  if digits is null and (coalesce(trim(p_whatsapp), '') <> '' or not exists (select 1 from public.profiles where id = p_account and is_owner)) then
    raise exception 'INVALID_WHATSAPP' using errcode = '22023';
  end if;
  if exists (select 1 from public.profiles where whatsapp = digits and whatsapp_verified_at is not null and role <> 'customer' and id <> p_account) then
    raise exception 'WHATSAPP_TAKEN' using errcode = '22023';
  end if;
  passed := exists (select 1 from public.staff_whatsapp_codes where asked_by = me and phone = digits and passed_at > now() - interval '1 hour');
  update public.profiles set whatsapp = digits,
    whatsapp_verified_at = case when passed then now() when whatsapp = digits then whatsapp_verified_at end
  where id = p_account and role <> 'customer';
  if not found then
    raise exception 'ACCOUNT_NOT_ELIGIBLE' using errcode = '22023';
  end if;
end;
$$;

-- El mío, y si el sistema me lo tiene que pedir al entrar.
create or replace function public.my_staff_whatsapp()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('whatsapp', whatsapp, 'needed', role <> 'customer' and not is_owner and whatsapp_verified_at is null)
  from public.profiles where id = (select auth.uid());
$$;

drop function if exists public.staff_whatsapps();
create function public.staff_whatsapps()
returns table (id uuid, whatsapp text, confirmed boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin', 'seller', 'packer']);
  return query select p.id, p.whatsapp, p.whatsapp_verified_at is not null from public.profiles p where p.role <> 'customer' and p.whatsapp is not null;
end;
$$;

-- El almuerzo --------------------------------------------------------------------
alter table public.staff_attendance add column if not exists lunch_reminded_at timestamptz;

-- A quiénes les quedan cinco minutos o menos. Cuenta desde que marcaron la salida al almuerzo.
create or replace function public.lunches_ending()
returns table (profile_id uuid, day date, name text, phone text, ends_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select mark.profile_id, mark.day, person.full_name, person.whatsapp, mark.lunch_out_at + config.lunch_minutes * interval '1 minute'
  from public.staff_attendance mark
  join public.profiles person on person.id = mark.profile_id
  cross join public.attendance_settings config
  where mark.day = public.store_day() and mark.lunch_in_at is null and mark.left_at is null and mark.lunch_reminded_at is null
    and person.role <> 'customer' and person.whatsapp is not null and person.whatsapp_verified_at is not null
    and config.lunch_minutes > 5
    and now() >= mark.lunch_out_at + (config.lunch_minutes - 5) * interval '1 minute'
    and now() < mark.lunch_out_at + config.lunch_minutes * interval '1 minute';
$$;

-- Los entrega ya apartados: nadie recibe el aviso dos veces.
create or replace function public.claim_lunch_reminders()
returns table (profile_id uuid, name text, phone text, ends_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
begin
  return query
  with claimed as (
    update public.staff_attendance mark set lunch_reminded_at = now()
    from public.lunches_ending() due
    where mark.profile_id = due.profile_id and mark.day = due.day and mark.lunch_reminded_at is null
    returning due.profile_id, due.name, due.phone, due.ends_at
  )
  select claimed.profile_id, claimed.name, claimed.phone, claimed.ends_at from claimed;
end;
$$;

-- WhaTicket no lo aceptó: se intenta otra vez al minuto, mientras siga a tiempo.
create or replace function public.release_lunch_reminder(p_profile uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.staff_attendance set lunch_reminded_at = null where profile_id = p_profile and day = public.store_day();
$$;

create or replace function public.lunch_tick()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  ping uuid;
begin
  if exists (select 1 from public.lunches_ending()) then
    insert into public.notice_pings default values returning id into ping;
    perform net.http_post(url := 'https://www.winkel.com.do/api/lunch-reminders', body := '{}'::jsonb,
      headers := jsonb_build_object('Content-Type', 'application/json', 'X-Winkel-Ping', ping), timeout_milliseconds := 55000);
  end if;
end;
$$;
select cron.schedule('winkel-almuerzo', '* * * * *', 'select public.lunch_tick()');

revoke all on function public.ten_digits(text), public.start_staff_whatsapp(uuid, uuid, text), public.confirm_staff_whatsapp(uuid, text, boolean), public.admin_set_staff_whatsapp(uuid, text),
  public.my_staff_whatsapp(), public.staff_whatsapps(), public.lunches_ending(), public.claim_lunch_reminders(), public.release_lunch_reminder(uuid), public.lunch_tick() from public, anon, authenticated;
grant execute on function public.confirm_staff_whatsapp(uuid, text, boolean), public.admin_set_staff_whatsapp(uuid, text), public.my_staff_whatsapp(), public.staff_whatsapps() to authenticated;
grant execute on function public.start_staff_whatsapp(uuid, uuid, text), public.claim_lunch_reminders(), public.release_lunch_reminder(uuid) to service_role;

notify pgrst, 'reload schema';
commit;
select 'LISTO: WhatsApp de los empleados con código y aviso de almuerzo' as resultado;
