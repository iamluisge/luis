-- Asistencia del personal de la tienda con reconocimiento facial, y nómina quincenal.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

create table if not exists public.attendance_settings (
  id boolean primary key default true check (id),
  opens time not null default '08:00',
  closes time not null default '18:00',
  lunch_minutes integer not null default 75 check (lunch_minutes between 0 and 240),
  -- Llegar o irse con esta diferencia no descuenta nada.
  grace_minutes integer not null default 10 check (grace_minutes between 0 and 60),
  check (closes > opens)
);
insert into public.attendance_settings default values on conflict do nothing;

-- Los dispositivos donde se puede marcar. Solo se guarda la llave pública: la privada no sale de cada uno.
create table if not exists public.attendance_devices (
  id text primary key,
  name text not null check (length(name) between 2 and 60),
  device_key jsonb not null,
  added_at timestamptz not null default now()
);

create table if not exists public.closed_days (day date primary key, note text not null check (length(trim(note)) between 2 and 80));

create table if not exists public.staff_pay (
  profile_id uuid primary key references public.profiles(id) on delete cascade,
  biweekly numeric(12, 2) not null check (biweekly > 0),
  hired_on date not null,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null
);

create table if not exists public.staff_faces (
  profile_id uuid primary key references public.profiles(id) on delete cascade,
  -- Medidas del rostro, no la foto. Vacías cuando administración lo borra.
  descriptor double precision[] check (array_length(descriptor, 1) = 128),
  photo text check (length(photo) <= 60000),
  consent_at timestamptz,
  -- Desde este día se le exige marcar. No cambia si se registra otra vez.
  tracked_from date not null
);

create table if not exists public.staff_attendance (
  profile_id uuid not null references public.profiles(id) on delete cascade,
  day date not null,
  came_at timestamptz,
  left_at timestamptz,
  -- Minutos fuera, si marcó salida y volvió el mismo día.
  away_minutes integer not null default 0 check (away_minutes >= 0),
  came_photo text check (length(came_photo) <= 60000),
  left_photo text check (length(left_photo) <= 60000),
  excused boolean not null default false,
  note text check (length(note) <= 200),
  -- Todo lo que marcó, aunque administración corrija la hora después.
  punches jsonb not null default '[]',
  edited_at timestamptz,
  edited_by uuid references public.profiles(id) on delete set null,
  primary key (profile_id, day),
  check (left_at > came_at)
);

create table if not exists public.staff_payroll (
  profile_id uuid not null references public.profiles(id) on delete cascade,
  starts date not null,
  -- La cuenta como estaba al pagarla.
  summary jsonb not null,
  paid_at timestamptz not null default now(),
  paid_by uuid references public.profiles(id) on delete set null,
  primary key (profile_id, starts)
);

alter table public.attendance_settings enable row level security;
alter table public.attendance_devices enable row level security;
alter table public.closed_days enable row level security;
alter table public.staff_pay enable row level security;
alter table public.staff_faces enable row level security;
alter table public.staff_attendance enable row level security;
alter table public.staff_payroll enable row level security;
revoke all on public.attendance_settings, public.attendance_devices, public.closed_days, public.staff_pay, public.staff_faces, public.staff_attendance, public.staff_payroll from anon, authenticated;

-- Cuentas ---------------------------------------------------------------------
-- Minutos que cuentan entre dos horas: el almuerzo se quita solo cuando pasa de 5 horas,
-- o lo que estuvo fuera si marcó y fue más.
create or replace function public.shift_minutes(p_span numeric, p_away integer, p_lunch integer, p_grace integer)
returns integer
language sql
immutable
set search_path = ''
as $$
  select greatest(0, floor(p_span - greatest(least(p_lunch, greatest(0, p_span - 300)), case when p_away > p_lunch + p_grace then p_away else 0 end)))::integer;
$$;

create or replace function public.attendance_days(p_profile uuid, p_from date, p_to date)
returns table (day date, state text, came_at timestamptz, left_at timestamptz, worked integer, late integer, missing integer, extra integer, note text, edited boolean)
language sql
stable
security definer
set search_path = ''
as $$
  with base as (
    select dates.day::date as day, mark.came_at, mark.left_at, coalesce(mark.away_minutes, 0) as away, coalesce(mark.excused, false) as excused,
      coalesce(mark.note, closed.note) as note, mark.edited_at is not null as edited, closed.day is not null as closed,
      extract(isodow from dates.day) > 5 as weekend, pay.hired_on, face.tracked_from,
      config.lunch_minutes as lunch, config.grace_minutes as grace,
      (dates.day::date + config.opens) at time zone 'America/Santo_Domingo' as opens,
      (dates.day::date + config.closes) at time zone 'America/Santo_Domingo' as closes,
      public.shift_minutes(extract(epoch from config.closes - config.opens) / 60, 0, config.lunch_minutes, config.grace_minutes) as full_day
    from public.attendance_settings config
    cross join generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') as dates(day)
    left join public.staff_attendance mark on mark.profile_id = p_profile and mark.day = dates.day::date
    left join public.closed_days closed on closed.day = dates.day::date
    left join public.staff_pay pay on pay.profile_id = p_profile
    left join public.staff_faces face on face.profile_id = p_profile
  ), timed as (
    select base.*,
      -- Lo que cuenta para el sueldo va dentro del horario; la tolerancia redondea a su favor.
      case when base.came_at <= opens + make_interval(mins => grace) then opens else base.came_at end as from_at,
      case when base.left_at >= closes - make_interval(mins => grace) then closes else base.left_at end as to_at
    from base
  ), judged as (
    select timed.*,
      case
        when weekend or closed then case when timed.came_at is not null then 'extra' when closed and not weekend then 'closed' end
        when timed.day < hired_on then 'not_hired'
        when tracked_from is null or timed.day < tracked_from then 'untracked'
        when excused then 'excused'
        when timed.came_at is not null and timed.left_at is not null then 'present'
        when timed.came_at is not null then case when timed.day = public.store_day() then 'working' else 'no_exit' end
        when timed.day < public.store_day() or (timed.day = public.store_day() and now() > closes) then 'absent'
        else 'pending'
      end as state,
      least(full_day, greatest(0, floor(extract(epoch from from_at - opens) / 60)))::integer as late_minutes
    from timed
  )
  select judged.day, judged.state, judged.came_at, judged.left_at,
    case when judged.left_at is not null then public.shift_minutes(extract(epoch from judged.left_at - judged.came_at) / 60, away, lunch, grace) else 0 end,
    case when judged.state in ('present', 'working', 'no_exit') then late_minutes else 0 end,
    case
      when judged.state in ('absent', 'not_hired') then full_day
      when judged.state = 'present' then greatest(0, full_day - public.shift_minutes(greatest(0, extract(epoch from to_at - from_at) / 60), away, lunch, grace))
      when judged.state in ('working', 'no_exit') then late_minutes
      else 0
    end,
    case
      when judged.state = 'extra' and judged.left_at is not null then public.shift_minutes(extract(epoch from judged.left_at - judged.came_at) / 60, away, lunch, grace)
      when judged.state = 'present' and judged.left_at > closes + make_interval(mins => grace) then floor(extract(epoch from judged.left_at - closes) / 60)::integer
      else 0
    end,
    judged.note, judged.edited
  from judged where judged.state is not null order by judged.day;
$$;

create or replace function public.period_end(p_starts date)
returns date
language sql
immutable
set search_path = ''
as $$
  select case extract(day from p_starts) when 1 then p_starts + 14 when 16 then (date_trunc('month', p_starts::timestamp) + interval '1 month - 1 day')::date end;
$$;

-- El mes son dos quincenas, y tiene 21.67 días de trabajo de lunes a viernes (260 al año).
create or replace function public.payroll_summary(p_profile uuid, p_starts date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  salary numeric := (select biweekly from public.staff_pay where profile_id = p_profile);
  full_day integer;
  totals record;
  day_rate numeric;
  discount numeric;
begin
  select public.shift_minutes(extract(epoch from closes - opens) / 60, 0, lunch_minutes, grace_minutes) into full_day from public.attendance_settings;
  select coalesce(sum(missing), 0) as missing, coalesce(sum(worked), 0) as worked, coalesce(sum(late), 0) as late, coalesce(sum(extra), 0) as extra,
    count(*) filter (where state = 'absent') as absences, count(*) filter (where state = 'no_exit') as no_exit,
    coalesce(sum(case when state = 'extra' then 0 else full_day - missing end), 0) as paid_minutes,
    coalesce(jsonb_agg(to_jsonb(marked)), '[]'::jsonb) as days
  into totals from public.attendance_days(p_profile, p_starts, public.period_end(p_starts)) marked;
  day_rate := salary * 2 / 21.67;
  discount := case when totals.paid_minutes = 0 then salary else least(salary, round(day_rate * totals.missing / full_day, 2)) end;
  return jsonb_build_object(
    'salary', salary, 'monthly', salary * 2, 'day_rate', round(day_rate, 2), 'hour_rate', round(day_rate * 60 / full_day, 2),
    'missing', totals.missing, 'worked', totals.worked, 'late', totals.late, 'extra', totals.extra,
    'absences', totals.absences, 'no_exit', totals.no_exit, 'discount', discount, 'pay', salary - discount, 'days', totals.days
  );
end;
$$;

-- Trabaja en la tienda: el delivery y el administrador principal no marcan.
create or replace function public.works_in_store(p_profile uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.profiles where id = p_profile and role in ('admin', 'seller', 'packer') and not is_owner);
$$;

create or replace function public.require_owner()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.profiles where id = (select auth.uid()) and is_owner and role = 'admin') then
    raise exception 'OWNER_ONLY' using errcode = '42501';
  end if;
end;
$$;

-- Administración corrige a los demás, nunca su propio sueldo ni sus horas.
create or replace function public.require_payroll_admin(p_account uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  if p_account = (select auth.uid()) then
    raise exception 'OWN_ACCOUNT' using errcode = '42501';
  end if;
end;
$$;

-- Lo que hace administración ---------------------------------------------------
create or replace function public.admin_set_staff_pay(p_account uuid, p_biweekly numeric, p_hired date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_payroll_admin(p_account);
  if not public.works_in_store(p_account) then
    raise exception 'ACCOUNT_NOT_ELIGIBLE' using errcode = '22023';
  end if;
  if p_biweekly is null or round(p_biweekly, 2) <= 0 or p_biweekly > 1000000 then
    raise exception 'INVALID_SALARY' using errcode = '22023';
  end if;
  insert into public.staff_pay (profile_id, biweekly, hired_on, updated_by)
  values (p_account, round(p_biweekly, 2), coalesce(p_hired, public.store_day()), (select auth.uid()))
  on conflict (profile_id) do update set biweekly = excluded.biweekly, hired_on = coalesce(p_hired, staff_pay.hired_on), updated_at = now(), updated_by = excluded.updated_by;
end;
$$;

create or replace function public.admin_payroll(p_starts date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  if public.period_end(p_starts) is null then
    raise exception 'INVALID_PERIOD' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'today', public.store_day(), 'ends', public.period_end(p_starts),
    'settings', (select jsonb_build_object('opens', to_char(opens, 'HH24:MI'), 'closes', to_char(closes, 'HH24:MI'), 'lunch', lunch_minutes, 'grace', grace_minutes) from public.attendance_settings),
    'closed', (select coalesce(jsonb_agg(to_jsonb(closed_days) order by day), '[]'::jsonb) from public.closed_days where day >= p_starts),
    'employees', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', person.id, 'name', person.full_name, 'role', person.role, 'hired_on', pay.hired_on, 'paid_at', paid.paid_at,
        'has_face', face.descriptor is not null, 'face_photo', face.photo
      ) || coalesce(paid.summary, public.payroll_summary(person.id, p_starts)) order by person.full_name), '[]'::jsonb)
      from public.profiles person
      left join public.staff_pay pay on pay.profile_id = person.id
      left join public.staff_faces face on face.profile_id = person.id
      left join public.staff_payroll paid on paid.profile_id = person.id and paid.starts = p_starts
      where public.works_in_store(person.id) or paid.profile_id is not null
        or (not person.is_owner and exists (select 1 from public.staff_attendance mark where mark.profile_id = person.id and mark.day between p_starts and public.period_end(p_starts)))
    )
  );
end;
$$;

create or replace function public.admin_attendance_photos(p_account uuid, p_day date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  return (select jsonb_build_object('came', came_photo, 'left', left_photo, 'punches', punches) from public.staff_attendance where profile_id = p_account and day = p_day);
end;
$$;

create or replace function public.admin_set_attendance(p_account uuid, p_day date, p_came time, p_left time, p_excused boolean, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  came timestamptz := (p_day + p_came) at time zone 'America/Santo_Domingo';
  gone timestamptz := (p_day + p_left) at time zone 'America/Santo_Domingo';
begin
  perform public.require_payroll_admin(p_account);
  if p_day is null or p_day > public.store_day() or (gone is not null and (came is null or gone <= came)) then
    raise exception 'INVALID_HOURS' using errcode = '22023';
  end if;
  if exists (select 1 from public.staff_payroll where profile_id = p_account and p_day between starts and public.period_end(starts)) then
    raise exception 'PERIOD_PAID' using errcode = '22023';
  end if;
  insert into public.staff_attendance as mark (profile_id, day, came_at, left_at, excused, note, edited_at, edited_by)
  values (p_account, p_day, came, gone, coalesce(p_excused, false), nullif(trim(p_note), ''), now(), (select auth.uid()))
  on conflict (profile_id, day) do update set
    -- Si no cambió el minuto, se queda la hora exacta que marcó.
    came_at = case when date_trunc('minute', mark.came_at) = excluded.came_at then mark.came_at else excluded.came_at end,
    left_at = case when date_trunc('minute', mark.left_at) = excluded.left_at then mark.left_at else excluded.left_at end,
    excused = excluded.excused, note = excluded.note, edited_at = now(), edited_by = excluded.edited_by;
end;
$$;

-- El sueldo y el rostro de cada empleado, para la pantalla de Empleados.
create or replace function public.admin_staff_files()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'full_day', (select public.shift_minutes(extract(epoch from closes - opens) / 60, 0, lunch_minutes, grace_minutes) from public.attendance_settings),
    'employees', (
      select coalesce(jsonb_agg(jsonb_build_object('id', person.id, 'biweekly', pay.biweekly, 'hired_on', pay.hired_on, 'has_face', face.descriptor is not null, 'face_photo', face.photo)), '[]'::jsonb)
      from public.profiles person
      left join public.staff_pay pay on pay.profile_id = person.id
      left join public.staff_faces face on face.profile_id = person.id
      where public.works_in_store(person.id)
    )
  );
end;
$$;

-- Los rostros los registra y los borra solo el administrador principal.
create or replace function public.face_distance(p_one double precision[], p_other double precision[])
returns double precision
language sql
immutable
set search_path = ''
as $$
  select sqrt(sum((one.value - other.value) ^ 2))
  from unnest(p_one) with ordinality one(value, place) join unnest(p_other) with ordinality other(value, place) using (place);
$$;

create or replace function public.owner_save_face(p_account uuid, p_descriptor double precision[], p_photo text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_owner();
  if not public.works_in_store(p_account) then
    raise exception 'ACCOUNT_NOT_ELIGIBLE' using errcode = '22023';
  end if;
  if array_length(p_descriptor, 1) is distinct from 128 or public.face_distance(p_descriptor, p_descriptor) is distinct from 0 then
    raise exception 'INVALID_FACE' using errcode = '22023';
  end if;
  if exists (select 1 from public.staff_faces where profile_id <> p_account and descriptor is not null and public.face_distance(descriptor, p_descriptor) < 0.4) then
    raise exception 'FACE_OF_ANOTHER' using errcode = '22023';
  end if;
  -- El día que se registra tarde no se le cuenta como tardanza.
  insert into public.staff_faces as face (profile_id, descriptor, photo, consent_at, tracked_from)
  select p_account, p_descriptor, p_photo, now(),
    case when now() <= (public.store_day() + opens) at time zone 'America/Santo_Domingo' + make_interval(mins => grace_minutes) then public.store_day() else public.store_day() + 1 end
  from public.attendance_settings
  on conflict (profile_id) do update set descriptor = excluded.descriptor, photo = excluded.photo, consent_at = excluded.consent_at;
end;
$$;

create or replace function public.owner_remove_face(p_account uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_owner();
  update public.staff_faces set descriptor = null, photo = null, consent_at = null where profile_id = p_account;
end;
$$;

create or replace function public.admin_pay_period(p_account uuid, p_starts date, p_paid boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  summary jsonb;
begin
  perform public.require_payroll_admin(p_account);
  if public.period_end(p_starts) is null or p_starts > public.store_day() then
    raise exception 'INVALID_PERIOD' using errcode = '22023';
  end if;
  if p_paid is not true then
    delete from public.staff_payroll where profile_id = p_account and starts = p_starts;
    return;
  end if;
  summary := public.payroll_summary(p_account, p_starts);
  if summary ->> 'salary' is null then
    raise exception 'INVALID_SALARY' using errcode = '22023';
  end if;
  insert into public.staff_payroll (profile_id, starts, summary, paid_by) values (p_account, p_starts, summary, (select auth.uid())) on conflict do nothing;
end;
$$;

create or replace function public.admin_set_closed_day(p_day date, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_owner();
  if nullif(trim(p_note), '') is null then
    delete from public.closed_days where day = p_day;
  else
    insert into public.closed_days (day, note) values (p_day, trim(p_note)) on conflict (day) do update set note = excluded.note;
  end if;
end;
$$;

create or replace function public.admin_set_schedule(p_opens time, p_closes time, p_lunch integer, p_grace integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_owner();
  update public.attendance_settings set opens = p_opens, closes = p_closes, lunch_minutes = p_lunch, grace_minutes = p_grace where id;
end;
$$;

-- El administrador principal decide en qué dispositivos se marca.
create or replace function public.owner_devices()
returns table (id text, name text, added_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.require_owner();
  return query select device.id, device.name, device.added_at from public.attendance_devices device order by device.added_at;
end;
$$;

create or replace function public.owner_add_device(p_key jsonb, p_name text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_owner();
  if p_key ->> 'kty' is distinct from 'EC' or p_key ->> 'crv' is distinct from 'P-256' or coalesce(length(p_key ->> 'x'), 0) <> 43 or coalesce(length(p_key ->> 'y'), 0) <> 43 or p_key ? 'd' then
    raise exception 'INVALID_DEVICE' using errcode = '22023';
  end if;
  insert into public.attendance_devices (id, name, device_key) values (p_key ->> 'x', trim(p_name), p_key)
  on conflict (id) do update set name = excluded.name, device_key = excluded.device_key;
end;
$$;

create or replace function public.owner_remove_device(p_id text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_owner();
  delete from public.attendance_devices where id = p_id;
end;
$$;

-- Lo que ve cada empleado ------------------------------------------------------
create or replace function public.my_attendance()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'works', public.works_in_store((select auth.uid())),
    'has_face', exists (select 1 from public.staff_faces where profile_id = (select auth.uid()) and descriptor is not null),
    'opens', to_char(config.opens, 'HH24:MI'), 'closes', to_char(config.closes, 'HH24:MI'),
    'today', (select jsonb_build_object('came_at', came_at, 'left_at', left_at) from public.staff_attendance where profile_id = (select auth.uid()) and day = public.store_day()),
    'days', (select coalesce(jsonb_agg(to_jsonb(marked) order by marked.day desc), '[]'::jsonb) from public.attendance_days((select auth.uid()), public.store_day() - 30, public.store_day()) marked where marked.state not in ('untracked', 'not_hired'))
  ) from public.attendance_settings config;
$$;

-- Lo que hace la página después de comprobar la firma del dispositivo ----------
create or replace function public.attendance_device(p_id text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$ select jsonb_build_object('key', device_key, 'name', name) from public.attendance_devices where id = p_id; $$;

-- Reconoce quién está frente a la cámara: el rostro más parecido, y claramente más que cualquier otro.
create or replace function public.staff_punch(p_descriptor double precision[], p_photo text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  p_profile uuid;
  person_name text;
  apart double precision;
  next_apart double precision;
  mark public.staff_attendance;
  kind text;
  moment timestamptz := now();
begin
  if array_length(p_descriptor, 1) is distinct from 128 then
    raise exception 'FACE_UNKNOWN' using errcode = '22023';
  end if;
  select near.profile_id, near.full_name, near.apart, near.next_apart into p_profile, person_name, apart, next_apart
  from (
    select face.profile_id, person.full_name, public.face_distance(face.descriptor, p_descriptor) as apart,
      lead(public.face_distance(face.descriptor, p_descriptor)) over (order by public.face_distance(face.descriptor, p_descriptor)) as next_apart
    from public.staff_faces face join public.profiles person on person.id = face.profile_id
    where face.descriptor is not null and public.works_in_store(face.profile_id)
  ) near order by near.apart limit 1;
  if apart is null or apart > 0.5 or next_apart - apart < 0.05 then
    raise exception 'FACE_UNKNOWN' using errcode = '22023';
  end if;

  insert into public.staff_attendance (profile_id, day) values (p_profile, public.store_day()) on conflict do nothing;
  select * into mark from public.staff_attendance where profile_id = p_profile and day = public.store_day() for update;
  if mark.punches <> '[]'::jsonb and (mark.punches -> -1 ->> 'at')::timestamptz > moment - interval '2 minutes' then
    raise exception 'TOO_SOON' using errcode = '22023';
  end if;
  kind := case when mark.came_at is null then 'came' when mark.left_at is null then 'left' else 'back' end;
  update public.staff_attendance set
    came_at = coalesce(came_at, moment),
    left_at = case kind when 'left' then moment end,
    away_minutes = away_minutes + case when kind = 'back' then greatest(0, floor(extract(epoch from moment - left_at) / 60))::integer else 0 end,
    came_photo = case when kind = 'came' then p_photo else came_photo end,
    left_photo = case when kind = 'left' then p_photo else left_photo end,
    punches = punches || jsonb_build_object('kind', kind, 'at', moment, 'apart', round(apart::numeric, 3))
  where profile_id = p_profile and day = mark.day;
  -- Las fotos solo hacen falta mientras se paga la quincena.
  update public.staff_attendance set came_photo = null, left_photo = null
  where day < public.store_day() - 60 and (came_photo is not null or left_photo is not null);
  return jsonb_build_object('name', person_name, 'kind', kind, 'at', moment);
end;
$$;

-- Permisos ----------------------------------------------------------------------
revoke all on function public.shift_minutes(numeric, integer, integer, integer), public.attendance_days(uuid, date, date), public.period_end(date), public.face_distance(double precision[], double precision[]),
  public.payroll_summary(uuid, date), public.works_in_store(uuid), public.require_owner(), public.require_payroll_admin(uuid),
  public.attendance_device(text), public.staff_punch(double precision[], text)
  from public, anon, authenticated;
grant execute on function public.attendance_device(text), public.staff_punch(double precision[], text) to service_role;
revoke all on function public.admin_set_staff_pay(uuid, numeric, date), public.admin_payroll(date), public.admin_attendance_photos(uuid, date),
  public.admin_set_attendance(uuid, date, time, time, boolean, text), public.admin_staff_files(), public.owner_save_face(uuid, double precision[], text), public.owner_remove_face(uuid), public.admin_pay_period(uuid, date, boolean),
  public.admin_set_closed_day(date, text), public.admin_set_schedule(time, time, integer, integer), public.owner_devices(), public.owner_add_device(jsonb, text), public.owner_remove_device(text), public.my_attendance()
  from public, anon;
grant execute on function public.admin_set_staff_pay(uuid, numeric, date), public.admin_payroll(date), public.admin_attendance_photos(uuid, date),
  public.admin_set_attendance(uuid, date, time, time, boolean, text), public.admin_staff_files(), public.owner_save_face(uuid, double precision[], text), public.owner_remove_face(uuid), public.admin_pay_period(uuid, date, boolean),
  public.admin_set_closed_day(date, text), public.admin_set_schedule(time, time, integer, integer), public.owner_devices(), public.owner_add_device(jsonb, text), public.owner_remove_device(text), public.my_attendance()
  to authenticated;

commit;
