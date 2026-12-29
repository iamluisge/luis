-- Empleados remotos, que trabajan desde casa: no marcan con el rostro. Su tiempo se cuenta solo, desde que entran con
-- su usuario y mientras trabajan en el sistema. Lo que no cumplan de su día se descuenta, y al entrar otra vez lo firman.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

-- Cuántos minutos al día trabaja desde casa, y desde cuándo. Sin minutos, volvió a ser de la tienda.
create table if not exists public.staff_remote (
  profile_id uuid not null references public.profiles(id) on delete cascade,
  starts date not null,
  minutes integer check (minutes between 30 and 960),
  primary key (profile_id, starts)
);
create table if not exists public.staff_remote_signs (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  signed_at timestamptz not null default now(),
  signature text not null check (signature like 'data:image/png;base64,%' and length(signature) <= 300000),
  -- Lo que decía el aviso cuando lo firmó.
  days jsonb not null
);
create index if not exists staff_remote_signs_person on public.staff_remote_signs (profile_id);
create table if not exists public.staff_remote_days (
  profile_id uuid not null references public.profiles(id) on delete cascade,
  day date not null,
  seconds integer not null default 0 check (seconds >= 0),
  started_at timestamptz,
  -- Hasta dónde está contado.
  last_at timestamptz,
  -- Veces seguidas que solo le contestó a Winky, sin guardar nada en el sistema.
  answers integer not null default 0,
  sign_id uuid references public.staff_remote_signs(id) on delete set null,
  primary key (profile_id, day)
);
create index if not exists staff_remote_days_sign on public.staff_remote_days (sign_id);
alter table public.staff_remote enable row level security;
alter table public.staff_remote_signs enable row level security;
alter table public.staff_remote_days enable row level security;
revoke all on public.staff_remote, public.staff_remote_signs, public.staff_remote_days from public, anon, authenticated;

-- Los minutos que debe trabajar desde casa ese día. Vacío si es de la tienda.
create or replace function public.remote_minutes(p_profile uuid, p_day date)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select minutes from public.staff_remote where profile_id = p_profile and starts <= p_day order by starts desc limit 1;
$$;

create or replace function public.owner_set_remote(p_account uuid, p_minutes integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  today constant date := public.store_day();
  before_today integer;
begin
  perform public.require_owner();
  if not public.works_in_store(p_account) then
    raise exception 'ACCOUNT_NOT_ELIGIBLE' using errcode = '22023';
  end if;
  if p_minutes not between 30 and 960 then
    raise exception 'INVALID_REMOTE' using errcode = '22023';
  end if;
  before_today := public.remote_minutes(p_account, today - 1);
  delete from public.staff_remote where profile_id = p_account and starts >= today;
  -- Volver a la tienda empieza mañana: hoy ya trabajó desde casa.
  if before_today is distinct from p_minutes then
    insert into public.staff_remote (profile_id, starts, minutes) values (p_account, case when p_minutes is null then today + 1 else today end, p_minutes);
  end if;
end;
$$;

-- Los días que trabaja desde casa, con las mismas columnas que los de la tienda.
create or replace function public.remote_days(p_profile uuid, p_from date, p_to date)
returns table (day date, state text, came_at timestamptz, lunch_out_at timestamptz, lunch_in_at timestamptz, left_at timestamptz,
  worked integer, late integer, lunch_over integer, early integer, missing integer, extra integer, note text, edited boolean)
language sql
stable
security definer
set search_path = ''
as $$
  with base as (
    select dates.day::date as day, public.remote_minutes(p_profile, dates.day::date) as full_day, public.remote_minutes(p_profile, dates.day::date - 1) is null as first_day,
      round(coalesce(done.seconds, 0) / 60.0)::integer as worked, done.started_at, done.last_at, coalesce(mark.excused, false) as excused,
      coalesce(mark.note, special.note) as note, mark.edited_at is not null as edited, special.day is not null and special.closes is null as closed,
      extract(isodow from dates.day) > 5 as weekend, pay.hired_on,
      -- Los días que la tienda sale más temprano, trabaja en proporción.
      coalesce(least(1, extract(epoch from special.closes - config.opens) / nullif(extract(epoch from config.closes - config.opens), 0)), 1) as share
    from public.attendance_settings config
    cross join generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') as dates(day)
    left join public.staff_remote_days done on done.profile_id = p_profile and done.day = dates.day::date
    left join public.staff_attendance mark on mark.profile_id = p_profile and mark.day = dates.day::date
    left join public.closed_days special on special.day = dates.day::date
    left join public.staff_pay pay on pay.profile_id = p_profile
  ), judged as (
    select base.*, round(full_day * share)::integer as needed,
      case
        when weekend or closed then case when base.worked > 0 then 'extra' when not weekend then 'closed' end
        when base.day < hired_on then 'not_hired'
        when excused then 'excused'
        when base.day > public.store_day() then 'pending'
        when base.worked >= round(full_day * share) then 'remote_done'
        when base.day = public.store_day() then 'remote_now'
        when first_day then 'remote_first'
        when base.worked = 0 then 'absent'
        else 'remote_short'
      end as state
    from base where full_day is not null
  )
  select judged.day, judged.state, judged.started_at, null::timestamptz, null::timestamptz, case when judged.day < public.store_day() then judged.last_at end, judged.worked, 0, 0, 0,
    case when judged.state = 'not_hired' then full_day when judged.state in ('absent', 'remote_short') then needed - judged.worked else 0 end,
    case when judged.state = 'extra' then judged.worked when judged.state = 'remote_done' then judged.worked - needed else 0 end,
    judged.note, judged.edited
  from judged where judged.state is not null;
$$;

-- Las cuentas de la tienda siguen igual, con otro nombre. "attendance_days" reparte cada día según cómo se trabajó.
do $$
begin
  if to_regprocedure('public.store_days(uuid, date, date)') is null then
    alter function public.attendance_days(uuid, date, date) rename to store_days;
  end if;
  if to_regprocedure('public.store_idle_check(boolean)') is null then
    alter function public.staff_idle_check(boolean) rename to store_idle_check;
  end if;
end;
$$;
create or replace function public.attendance_days(p_profile uuid, p_from date, p_to date)
returns table (day date, state text, came_at timestamptz, lunch_out_at timestamptz, lunch_in_at timestamptz, left_at timestamptz,
  worked integer, late integer, lunch_over integer, early integer, missing integer, extra integer, note text, edited boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select * from public.store_days(p_profile, p_from, p_to) marked where public.remote_minutes(p_profile, marked.day) is null
  union all
  select * from public.remote_days(p_profile, p_from, p_to)
  order by 1;
$$;

-- Contar el tiempo -------------------------------------------------------------
-- Cada vez que guarda algo o contesta, se suma lo que pasó desde la vez anterior. Si pasó demasiado, ese rato no trabajó.
create or replace function public.remote_worked(p_profile uuid, p_real boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  today constant date := public.store_day();
  counted public.staff_remote_days;
begin
  insert into public.staff_remote_days (profile_id, day, started_at, last_at) values (p_profile, today, now(), now()) on conflict do nothing;
  select * into counted from public.staff_remote_days where profile_id = p_profile and day = today for update;
  update public.staff_remote_days set
    -- Contestar sin haber guardado nada cuenta dos veces seguidas; a la tercera ya no suma.
    seconds = seconds + case when now() - counted.last_at <= interval '9 minutes' and (p_real or counted.answers < 2) then greatest(0, extract(epoch from now() - counted.last_at))::integer else 0 end,
    started_at = coalesce(counted.started_at, now()), last_at = greatest(counted.last_at, now()), answers = case when p_real then 0 else counted.answers + 1 end
  where profile_id = p_profile and day = today;
end;
$$;

drop function if exists public.staff_worked(uuid);
create or replace function public.staff_worked(p_profile uuid, p_real boolean default true)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.staff_activity as activity (profile_id) values (p_profile)
  on conflict (profile_id) do update set seen_at = now();
  if public.remote_minutes(p_profile, public.store_day()) is not null then
    perform public.remote_worked(p_profile, p_real);
  end if;
end;
$$;

create or replace function public.staff_idle_answer(p_id uuid, p_answer text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if length(trim(coalesce(p_answer, ''))) not between 3 and 300 then
    raise exception 'ANSWER_REQUIRED' using errcode = '22023';
  end if;
  update public.staff_idle set answered_at = now(), answer = trim(p_answer)
  where id = p_id and profile_id = (select auth.uid()) and answered_at is null and returned_at is null and asked_at > now() - interval '70 seconds';
  if not found then
    raise exception 'TOO_LATE' using errcode = '22023';
  end if;
  perform public.staff_worked((select auth.uid()), false);
end;
$$;

-- Los días de los últimos 30 que no cumplió y todavía no ha firmado.
create or replace function public.remote_unsigned(p_profile uuid)
returns table (day date, worked integer, missing integer, amount numeric)
language sql
stable
security definer
set search_path = ''
as $$
  select marked.day, marked.worked, marked.missing, round(pay.biweekly * 2 / 21.67 * marked.missing / public.remote_minutes(p_profile, marked.day), 2)
  from public.remote_days(p_profile, public.store_day() - 30, public.store_day() - 1) marked
  left join public.staff_pay pay on pay.profile_id = p_profile
  where marked.state in ('absent', 'remote_short') and marked.missing > 0
    and not exists (select 1 from public.staff_remote_days done where done.profile_id = p_profile and done.day = marked.day and done.sign_id is not null)
  order by marked.day;
$$;

-- Lo mismo que en la tienda, pero sin Wi-Fi, rostro ni horario: "today" es lo que lleva hoy; "days", los días que tiene
-- que firmar; "away", el rato que no contó porque no contestó.
create or replace function public.remote_idle_check(p_profile uuid, p_ask boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  today constant date := public.store_day();
  entered constant timestamptz := public.signed_in_at();
  counted public.staff_remote_days;
  pending public.staff_idle;
  away public.staff_idle;
  owed jsonb;
  needed integer;
  answer jsonb;
begin
  insert into public.staff_remote_days (profile_id, day, started_at, last_at) values (p_profile, today, now(), now()) on conflict do nothing;
  -- Dos pantallas a la vez no preguntan dos veces.
  select * into counted from public.staff_remote_days where profile_id = p_profile and day = today for update;

  update public.staff_idle set returned_at = entered
  where profile_id = p_profile and answered_at is null and returned_at is null and asked_at <= now() - interval '1 minute' and entered > asked_at + interval '1 minute';
  if exists (select 1 from public.staff_idle where profile_id = p_profile and answered_at is null and returned_at is null and asked_at <= now() - interval '1 minute') then
    return jsonb_build_object('expired', true);
  end if;
  select * into pending from public.staff_idle where profile_id = p_profile and answered_at is null and returned_at is null order by asked_at desc limit 1;

  -- Entró otra vez, o abrió el sistema después de un rato: la cuenta empieza de nuevo ahí, y lo de en medio no suma.
  if counted.last_at is null or (entered > counted.last_at and entered < now()) then
    counted.last_at := least(entered, now());
  end if;
  if pending.id is null and now() - counted.last_at > interval '9 minutes' then
    counted.last_at := now();
  end if;
  update public.staff_remote_days set last_at = counted.last_at, started_at = coalesce(started_at, counted.last_at) where profile_id = p_profile and day = today;

  -- Lo de otros días va en el aviso que firma.
  update public.staff_idle set answered_at = now() where profile_id = p_profile and answered_at is null and returned_at is not null and day < today;
  select * into away from public.staff_idle where profile_id = p_profile and answered_at is null and returned_at is not null order by asked_at limit 1;
  select jsonb_agg(to_jsonb(unsigned) order by unsigned.day) into owed from public.remote_unsigned(p_profile) unsigned;

  select case when extract(isodow from today) > 5 or (special.day is not null and special.closes is null) then 0
    else round(public.remote_minutes(p_profile, today) * coalesce(least(1, extract(epoch from special.closes - config.opens) / nullif(extract(epoch from config.closes - config.opens), 0)), 1)) end
  into needed from public.attendance_settings config left join public.closed_days special on special.day = today;

  answer := jsonb_strip_nulls(jsonb_build_object(
    'today', jsonb_build_object('seconds', floor(counted.seconds + extract(epoch from now() - counted.last_at)), 'needed', needed * 60), 'days', owed,
    'away', case when away.id is not null then jsonb_build_object('id', away.id, 'since', away.since, 'returned', away.returned_at, 'minutes', floor(extract(epoch from away.returned_at - away.since) / 60)) end));

  -- Cuando ya cumplió su día no se le pregunta más.
  if pending.id is null and counted.seconds < needed * 60 and counted.last_at <= now() - interval '5 minutes' then
    answer := answer || jsonb_build_object('due', true);
    if coalesce(p_ask, false) then
      insert into public.staff_idle (profile_id, day, since) values (p_profile, today, counted.last_at) returning * into pending;
    end if;
  end if;
  if pending.id is not null then
    answer := answer || jsonb_build_object('due', true, 'id', pending.id, 'waited', extract(epoch from now() - pending.asked_at));
  end if;
  return answer;
end;
$$;

create or replace function public.staff_idle_check(p_ask boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me constant uuid := (select auth.uid());
begin
  if me is not null and public.works_in_store(me) and public.remote_minutes(me, public.store_day()) is not null then
    return public.remote_idle_check(me, p_ask);
  end if;
  return public.store_idle_check(p_ask);
end;
$$;

-- Vio cuánto tiempo no le contó.
create or replace function public.staff_away_seen(p_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.staff_idle set answered_at = now()
  where id = p_id and profile_id = (select auth.uid()) and answered_at is null and returned_at is not null and public.remote_minutes(profile_id, day) is not null;
$$;

create or replace function public.staff_remote_sign(p_days date[], p_signature text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me constant uuid := (select auth.uid());
  signed jsonb;
  sign uuid;
begin
  if p_signature is null then
    raise exception 'SIGNATURE_REQUIRED' using errcode = '22023';
  end if;
  select jsonb_agg(to_jsonb(unsigned) order by unsigned.day) into signed from public.remote_unsigned(me) unsigned where unsigned.day = any (p_days);
  if signed is null then
    raise exception 'NOT_FOUND' using errcode = '22023';
  end if;
  insert into public.staff_remote_signs (profile_id, signature, days) values (me, p_signature, signed) returning id into sign;
  insert into public.staff_remote_days (profile_id, day, sign_id)
  select me, (item ->> 'day')::date, sign from jsonb_array_elements(signed) item
  on conflict (profile_id, day) do update set sign_id = excluded.sign_id;
end;
$$;

-- La firma de un día que no cumplió: la ve la administración y quien la hizo.
create or replace function public.remote_day_signature(p_account uuid, p_day date)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select sign.signature from public.staff_remote_days done join public.staff_remote_signs sign on sign.id = done.sign_id
  where done.profile_id = p_account and done.day = p_day and (p_account = (select auth.uid()) or (select public.has_admin_role()));
$$;

-- Lo de los remotos no le llega al administrador principal: se avisa a ellos mismos.
create or replace function public.pending_excuses()
returns table (id uuid, name text, answer text)
language sql
stable
security definer
set search_path = ''
as $$
  select idle.id, person.full_name, idle.answer
  from public.staff_idle idle join public.profiles person on person.id = idle.profile_id
  where exists (select 1 from public.profiles where profiles.id = (select auth.uid()) and is_owner)
    and idle.answer is not null and not idle.forgiven and not idle.charged and idle.day > public.store_day() - 16
    and public.remote_minutes(idle.profile_id, idle.day) is null
    and not exists (select 1 from public.staff_payroll paid where paid.profile_id = idle.profile_id and idle.day between paid.starts and public.period_end(paid.starts))
  order by idle.answered_at desc;
$$;

drop function if exists public.staff_idle_list();
create function public.staff_idle_list()
returns table (id uuid, name text, day date, since timestamptz, asked_at timestamptz, answered_at timestamptz, returned_at timestamptz, signed boolean, answer text, forgiven boolean, charged boolean, minutes integer, paid boolean, remote boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select idle.id, person.full_name, idle.day, idle.since, idle.asked_at, idle.answered_at, idle.returned_at, idle.signature is not null, idle.answer, idle.forgiven, idle.charged,
    case when home.remote then coalesce(floor(extract(epoch from idle.returned_at - idle.since) / 60), 0)::integer else public.idle_minutes(idle) end,
    exists (select 1 from public.staff_payroll paid where paid.profile_id = idle.profile_id and idle.day between paid.starts and public.period_end(paid.starts)), home.remote
  from public.staff_idle idle join public.profiles person on person.id = idle.profile_id
  cross join lateral (select public.remote_minutes(idle.profile_id, idle.day) is not null as remote) home
  where idle.day > public.store_day() - 16
    and (idle.profile_id = (select auth.uid()) or (not home.remote and exists (select 1 from public.profiles where profiles.id = (select auth.uid()) and is_owner)))
  order by idle.asked_at desc limit 300;
$$;

-- Nómina ------------------------------------------------------------------------
-- Igual que antes, pero el día completo de un remoto es el que se le puso. Si cambió a mitad de quincena, cada día vale lo suyo.
create or replace function public.payroll_summary(p_profile uuid, p_starts date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  salary numeric := (select biweekly from public.staff_pay where profile_id = p_profile);
  store_day integer;
  full_day integer;
  totals record;
  idle integer;
  missed integer;
  owed integer;
  day_rate numeric;
  discount numeric;
begin
  select public.shift_minutes(extract(epoch from closes - opens) / 60, 0, lunch_minutes, 0) into store_day from public.attendance_settings;
  full_day := coalesce(public.remote_minutes(p_profile, public.period_end(p_starts)), store_day);
  select coalesce(round(sum(missing * weight) filter (where state <> 'not_hired')), 0)::integer as missing, coalesce(round(sum(missing * weight) filter (where state = 'not_hired')), 0)::integer as before_hired,
    coalesce(sum(worked), 0) as worked, coalesce(sum(late), 0) as late, coalesce(sum(lunch_over), 0) as lunch_over, coalesce(sum(early), 0) as early, coalesce(round(sum(extra * weight)), 0)::integer as extra,
    count(*) filter (where state in ('absent', 'no_return')) as absences, count(*) filter (where state = 'no_exit') as no_exit,
    count(*) filter (where state not in ('absent', 'not_hired')) as there,
    coalesce(array_agg(day) filter (where state in ('present', 'working', 'lunch')), '{}') as counted,
    coalesce(jsonb_agg(to_jsonb(marked) - 'weight' order by day), '[]'::jsonb) as days
  into totals from (
    select each_day.*, full_day::numeric / coalesce(public.remote_minutes(p_profile, each_day.day), store_day) as weight
    from public.attendance_days(p_profile, p_starts, public.period_end(p_starts)) each_day
  ) marked;
  select coalesce(sum(public.idle_minutes(quiet)), 0)::integer into idle from public.staff_idle quiet where quiet.profile_id = p_profile and quiet.day = any (totals.counted);
  missed := totals.missing + idle;
  owed := totals.before_hired + greatest(0, missed - totals.extra);
  day_rate := salary * 2 / 21.67;
  discount := case when totals.there = 0 then salary else least(salary, round(day_rate * owed / full_day, 2)) end;
  return jsonb_build_object(
    'salary', salary, 'monthly', salary * 2, 'day_rate', round(day_rate, 2), 'hour_rate', round(day_rate * 60 / full_day, 2),
    'missing', missed, 'idle', idle, 'worked', totals.worked, 'late', totals.late, 'lunch_over', totals.lunch_over, 'early', totals.early, 'extra', totals.extra,
    'covered', least(missed, totals.extra), 'owed', greatest(0, missed - totals.extra), 'extra_left', greatest(0, totals.extra - missed),
    'absences', totals.absences, 'no_exit', totals.no_exit, 'discount', discount, 'pay', salary - discount, 'days', totals.days
  );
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
        'has_face', face.descriptor is not null, 'face_photo', face.photo,
        'remote', public.remote_minutes(person.id, least(public.store_day(), public.period_end(p_starts))),
        'remote_days', (select coalesce(jsonb_agg(dates.day::date), '[]'::jsonb) from generate_series(p_starts::timestamp, public.period_end(p_starts)::timestamp, interval '1 day') as dates(day) where public.remote_minutes(person.id, dates.day::date) is not null)
      ) || coalesce(paid.summary, public.payroll_summary(person.id, p_starts)) order by person.full_name), '[]'::jsonb)
      from public.profiles person
      left join public.staff_pay pay on pay.profile_id = person.id
      left join public.staff_faces face on face.profile_id = person.id
      left join public.staff_payroll paid on paid.profile_id = person.id and paid.starts = p_starts
      where public.works_in_store(person.id) or paid.profile_id is not null
        or (not person.is_owner and (exists (select 1 from public.staff_attendance mark where mark.profile_id = person.id and mark.day between p_starts and public.period_end(p_starts))
          or exists (select 1 from public.staff_remote_days done where done.profile_id = person.id and done.day between p_starts and public.period_end(p_starts))))
    )
  );
end;
$$;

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
      -- Con "remote" de mañana: quien vuelve a la tienda cambia desde mañana, y aquí ya se ve el cambio.
      select coalesce(jsonb_agg(jsonb_build_object('id', person.id, 'biweekly', pay.biweekly, 'hired_on', pay.hired_on, 'has_face', face.descriptor is not null, 'face_photo', face.photo, 'remote', public.remote_minutes(person.id, public.store_day() + 1))), '[]'::jsonb)
      from public.profiles person
      left join public.staff_pay pay on pay.profile_id = person.id
      left join public.staff_faces face on face.profile_id = person.id
      where public.works_in_store(person.id)
    )
  );
end;
$$;

create or replace function public.my_attendance()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'works', public.works_in_store((select auth.uid())),
    'remote', public.remote_minutes((select auth.uid()), public.store_day()),
    'has_face', exists (select 1 from public.staff_faces where profile_id = (select auth.uid()) and descriptor is not null),
    'opens', to_char(config.opens, 'HH24:MI'), 'closes', to_char(config.closes, 'HH24:MI'),
    'today', (select jsonb_build_object('came_at', came_at, 'left_at', left_at) from public.staff_attendance where profile_id = (select auth.uid()) and day = public.store_day()),
    'days', (select coalesce(jsonb_agg(to_jsonb(marked) order by marked.day desc), '[]'::jsonb) from public.attendance_days((select auth.uid()), public.store_day() - 30, public.store_day()) marked where marked.state not in ('untracked', 'not_hired'))
  ) from public.attendance_settings config;
$$;

revoke all on function public.remote_minutes(uuid, date), public.remote_days(uuid, date, date), public.store_days(uuid, date, date), public.attendance_days(uuid, date, date), public.remote_worked(uuid, boolean), public.staff_worked(uuid, boolean),
  public.remote_unsigned(uuid), public.remote_idle_check(uuid, boolean), public.store_idle_check(boolean) from public, anon, authenticated;
revoke all on function public.owner_set_remote(uuid, integer), public.staff_idle_check(boolean), public.staff_away_seen(uuid), public.staff_remote_sign(date[], text), public.remote_day_signature(uuid, date), public.staff_idle_list() from public, anon;
grant execute on function public.owner_set_remote(uuid, integer), public.staff_idle_check(boolean), public.staff_away_seen(uuid), public.staff_remote_sign(date[], text), public.remote_day_signature(uuid, date), public.staff_idle_list() to authenticated;

commit;
select 'LISTO: empleados remotos' as resultado;
