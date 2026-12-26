-- Cuatro registros al día (llegada, salida a almorzar, regreso y salida), horas extra que cubren
-- las que faltaron, y días en que la tienda cierra o sale más temprano.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

alter table public.staff_attendance
  add column if not exists lunch_out_at timestamptz,
  add column if not exists lunch_in_at timestamptz,
  add column if not exists lunch_out_photo text check (length(lunch_out_photo) <= 60000),
  add column if not exists lunch_in_photo text check (length(lunch_in_photo) <= 60000);
alter table public.staff_attendance drop column if exists away_minutes;
-- Con hora, ese día se sale más temprano. Sin hora, está cerrado.
alter table public.closed_days add column if not exists closes time;

drop function if exists public.attendance_days(uuid, date, date);
create function public.attendance_days(p_profile uuid, p_from date, p_to date)
returns table (day date, state text, came_at timestamptz, lunch_out_at timestamptz, lunch_in_at timestamptz, left_at timestamptz,
  worked integer, late integer, lunch_over integer, early integer, missing integer, extra integer, note text, edited boolean)
language sql
stable
security definer
set search_path = ''
as $$
  with base as (
    select dates.day::date as day, mark.came_at, mark.lunch_out_at, mark.lunch_in_at, mark.left_at, coalesce(mark.excused, false) as excused,
      coalesce(mark.note, special.note) as note, mark.edited_at is not null as edited, special.day is not null and special.closes is null as closed,
      extract(isodow from dates.day) > 5 as weekend, pay.hired_on, face.tracked_from,
      config.lunch_minutes as lunch, config.grace_minutes as grace,
      (dates.day::date + config.opens) at time zone 'America/Santo_Domingo' as opens,
      (dates.day::date + coalesce(special.closes, config.closes)) at time zone 'America/Santo_Domingo' as closes,
      public.shift_minutes(extract(epoch from config.closes - config.opens) / 60, 0, config.lunch_minutes, 0) as full_day,
      public.shift_minutes(extract(epoch from coalesce(special.closes, config.closes) - config.opens) / 60, 0, config.lunch_minutes, 0) as asked
    from public.attendance_settings config
    cross join generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') as dates(day)
    left join public.staff_attendance mark on mark.profile_id = p_profile and mark.day = dates.day::date
    left join public.closed_days special on special.day = dates.day::date
    left join public.staff_pay pay on pay.profile_id = p_profile
    left join public.staff_faces face on face.profile_id = p_profile
  ), timed as (
    select base.*,
      -- Lo que cuenta para el sueldo va dentro del horario; la tolerancia redondea a su favor.
      case when base.came_at <= opens + make_interval(mins => grace) then opens else base.came_at end as from_at,
      case when base.left_at >= closes - make_interval(mins => grace) then closes else base.left_at end as to_at,
      floor(extract(epoch from base.lunch_in_at - base.lunch_out_at) / 60)::integer as lunch_taken
    from base
  ), judged as (
    select timed.*,
      case
        when weekend or closed then case when timed.came_at is not null then 'extra' when closed and not weekend then 'closed' end
        when timed.day < hired_on then 'not_hired'
        when tracked_from is null or timed.day < tracked_from then 'untracked'
        when excused then 'excused'
        when timed.came_at is not null and timed.left_at is not null then 'present'
        when timed.came_at is not null and timed.day = public.store_day() then case when timed.lunch_out_at is not null and timed.lunch_in_at is null then 'lunch' else 'working' end
        when timed.came_at is not null then case when timed.lunch_out_at is not null and timed.lunch_in_at is null then 'no_return' else 'no_exit' end
        when timed.day < public.store_day() or (timed.day = public.store_day() and now() > closes) then 'absent'
        else 'pending'
      end as state,
      least(asked, greatest(0, floor(extract(epoch from from_at - opens) / 60)))::integer as late_minutes,
      greatest(0, coalesce(lunch_taken, 0) - lunch) as over_minutes,
      -- Sin salida solo vale lo que se puede comprobar: hasta que salió a almorzar.
      case
        when timed.left_at is not null and lunch_taken is not null then greatest(0, floor(extract(epoch from timed.left_at - timed.came_at) / 60) - lunch_taken)
        when timed.left_at is not null then public.shift_minutes(extract(epoch from timed.left_at - timed.came_at) / 60, 0, lunch, 0)
        when timed.lunch_out_at is not null then floor(extract(epoch from timed.lunch_out_at - timed.came_at) / 60)
        else 0
      end::integer as worked_minutes,
      case
        when timed.left_at is not null then public.shift_minutes(greatest(0, extract(epoch from to_at - from_at) / 60), 0, lunch, 0) - greatest(0, coalesce(lunch_taken, 0) - lunch)
        when timed.lunch_out_at is not null then floor(greatest(0, extract(epoch from least(timed.lunch_out_at, closes) - from_at) / 60))
        else 0
      end::integer as counted
    from timed
  )
  select judged.day, judged.state, judged.came_at, judged.lunch_out_at, judged.lunch_in_at, judged.left_at, worked_minutes,
    case when judged.state in ('present', 'working', 'lunch', 'no_return', 'no_exit') then late_minutes else 0 end,
    case when judged.state in ('present', 'working', 'no_exit') then over_minutes else 0 end,
    case when judged.state = 'present' then greatest(0, floor(extract(epoch from closes - to_at) / 60))::integer else 0 end,
    case
      when judged.state in ('absent', 'not_hired') then full_day
      when judged.state in ('present', 'no_return', 'no_exit') then greatest(0, asked - greatest(0, counted))
      when judged.state in ('working', 'lunch') then late_minutes + over_minutes
      else 0
    end,
    case
      when judged.state = 'extra' then worked_minutes
      when judged.state = 'present' and judged.left_at > closes + make_interval(mins => grace) then floor(extract(epoch from judged.left_at - greatest(closes, judged.came_at)) / 60)::integer
      else 0
    end,
    judged.note, judged.edited
  from judged where judged.state is not null order by judged.day;
$$;

-- El mes son dos quincenas, y tiene 21.67 días de trabajo de lunes a viernes (260 al año).
-- Las horas extra cubren primero las que faltaron en la misma quincena; las que sobran se muestran aparte.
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
  owed integer;
  day_rate numeric;
  discount numeric;
begin
  select public.shift_minutes(extract(epoch from closes - opens) / 60, 0, lunch_minutes, 0) into full_day from public.attendance_settings;
  select coalesce(sum(missing) filter (where state <> 'not_hired'), 0)::integer as missing, coalesce(sum(missing) filter (where state = 'not_hired'), 0)::integer as before_hired,
    coalesce(sum(worked), 0) as worked, coalesce(sum(late), 0) as late, coalesce(sum(lunch_over), 0) as lunch_over, coalesce(sum(early), 0) as early, coalesce(sum(extra), 0)::integer as extra,
    count(*) filter (where state in ('absent', 'no_return')) as absences, count(*) filter (where state = 'no_exit') as no_exit,
    count(*) filter (where state not in ('absent', 'not_hired')) as there,
    coalesce(jsonb_agg(to_jsonb(marked)), '[]'::jsonb) as days
  into totals from public.attendance_days(p_profile, p_starts, public.period_end(p_starts)) marked;
  owed := totals.before_hired + greatest(0, totals.missing - totals.extra);
  day_rate := salary * 2 / 21.67;
  discount := case when totals.there = 0 then salary else least(salary, round(day_rate * owed / full_day, 2)) end;
  return jsonb_build_object(
    'salary', salary, 'monthly', salary * 2, 'day_rate', round(day_rate, 2), 'hour_rate', round(day_rate * 60 / full_day, 2),
    'missing', totals.missing, 'worked', totals.worked, 'late', totals.late, 'lunch_over', totals.lunch_over, 'early', totals.early, 'extra', totals.extra,
    'covered', least(totals.missing, totals.extra), 'owed', greatest(0, totals.missing - totals.extra), 'extra_left', greatest(0, totals.extra - totals.missing),
    'absences', totals.absences, 'no_exit', totals.no_exit, 'discount', discount, 'pay', salary - discount, 'days', totals.days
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
  return (select jsonb_build_object('came', came_photo, 'lunch_out', lunch_out_photo, 'lunch_in', lunch_in_photo, 'left', left_photo, 'punches', punches) from public.staff_attendance where profile_id = p_account and day = p_day);
end;
$$;

drop function if exists public.admin_set_attendance(uuid, date, time, time, boolean, text);
create or replace function public.admin_set_attendance(p_account uuid, p_day date, p_came time, p_lunch_out time, p_lunch_in time, p_left time, p_excused boolean, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  -- Si no cambió el minuto, se queda la hora exacta que marcó.
  mark public.staff_attendance := (select existing from public.staff_attendance existing where profile_id = p_account and day = p_day);
  zone constant text := 'America/Santo_Domingo';
begin
  perform public.require_payroll_admin(p_account);
  if p_day is null or p_day > public.store_day()
    or (p_came is null and coalesce(p_lunch_out, p_lunch_in, p_left) is not null)
    or (p_lunch_in is not null and p_lunch_out is null)
    or p_lunch_out <= p_came or p_lunch_in <= p_lunch_out or p_left <= greatest(p_came, p_lunch_out, p_lunch_in) then
    raise exception 'INVALID_HOURS' using errcode = '22023';
  end if;
  if exists (select 1 from public.staff_payroll where profile_id = p_account and p_day between starts and public.period_end(starts)) then
    raise exception 'PERIOD_PAID' using errcode = '22023';
  end if;
  insert into public.staff_attendance (profile_id, day) values (p_account, p_day) on conflict do nothing;
  update public.staff_attendance set
    came_at = case when to_char(mark.came_at at time zone zone, 'HH24:MI') = to_char(p_came, 'HH24:MI') then mark.came_at else (p_day + p_came) at time zone zone end,
    lunch_out_at = case when to_char(mark.lunch_out_at at time zone zone, 'HH24:MI') = to_char(p_lunch_out, 'HH24:MI') then mark.lunch_out_at else (p_day + p_lunch_out) at time zone zone end,
    lunch_in_at = case when to_char(mark.lunch_in_at at time zone zone, 'HH24:MI') = to_char(p_lunch_in, 'HH24:MI') then mark.lunch_in_at else (p_day + p_lunch_in) at time zone zone end,
    left_at = case when to_char(mark.left_at at time zone zone, 'HH24:MI') = to_char(p_left, 'HH24:MI') then mark.left_at else (p_day + p_left) at time zone zone end,
    excused = coalesce(p_excused, false), note = nullif(trim(p_note), ''), edited_at = now(), edited_by = (select auth.uid())
  where profile_id = p_account and day = p_day;
end;
$$;

drop function if exists public.admin_set_closed_day(date, text);
create or replace function public.admin_set_closed_day(p_day date, p_note text, p_closes time)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_owner();
  if nullif(trim(p_note), '') is null then
    delete from public.closed_days where day = p_day;
    return;
  end if;
  if p_closes <= (select opens from public.attendance_settings) then
    raise exception 'INVALID_HOURS' using errcode = '22023';
  end if;
  insert into public.closed_days (day, note, closes) values (p_day, trim(p_note), p_closes)
  on conflict (day) do update set note = excluded.note, closes = excluded.closes;
end;
$$;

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
  closing timestamptz;
  has_lunch boolean;
  over integer := 0;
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
  if mark.left_at is not null then
    raise exception 'DAY_DONE' using errcode = '22023';
  end if;
  select (mark.day + coalesce(special.closes, config.closes)) at time zone 'America/Santo_Domingo' - make_interval(mins => config.grace_minutes),
    coalesce(special.closes, config.closes) - config.opens > interval '5 hours'
  into closing, has_lunch
  from public.attendance_settings config left join public.closed_days special on special.day = mark.day;
  -- Llegada, salida a almorzar, regreso y salida. A la hora de cerrar, lo que marque es la salida.
  kind := case
    when mark.came_at is null then 'came'
    when moment >= closing or (mark.lunch_out_at is null and not has_lunch) or mark.lunch_in_at is not null then 'left'
    when mark.lunch_out_at is null then 'lunch_out'
    else 'lunch_in'
  end;
  if kind = 'lunch_in' then
    select greatest(0, floor(extract(epoch from moment - mark.lunch_out_at) / 60) - lunch_minutes) into over from public.attendance_settings;
  end if;
  update public.staff_attendance set
    came_at = case when kind = 'came' then moment else came_at end,
    lunch_out_at = case when kind = 'lunch_out' then moment else lunch_out_at end,
    lunch_in_at = case when kind = 'lunch_in' then moment else lunch_in_at end,
    left_at = case when kind = 'left' then moment end,
    came_photo = case when kind = 'came' then p_photo else came_photo end,
    lunch_out_photo = case when kind = 'lunch_out' then p_photo else lunch_out_photo end,
    lunch_in_photo = case when kind = 'lunch_in' then p_photo else lunch_in_photo end,
    left_photo = case when kind = 'left' then p_photo else left_photo end,
    punches = punches || jsonb_build_object('kind', kind, 'at', moment, 'apart', round(apart::numeric, 3))
  where profile_id = p_profile and day = mark.day;
  -- Las fotos solo hacen falta mientras se paga la quincena.
  update public.staff_attendance set came_photo = null, lunch_out_photo = null, lunch_in_photo = null, left_photo = null
  where day < public.store_day() - 60 and coalesce(came_photo, lunch_out_photo, lunch_in_photo, left_photo) is not null;
  return jsonb_build_object('name', person_name, 'kind', kind, 'at', moment, 'over', over);
end;
$$;

revoke all on function public.attendance_days(uuid, date, date) from public, anon, authenticated;
revoke all on function public.admin_set_attendance(uuid, date, time, time, time, time, boolean, text), public.admin_set_closed_day(date, text, time) from public, anon;
grant execute on function public.admin_set_attendance(uuid, date, time, time, time, time, boolean, text), public.admin_set_closed_day(date, text, time) to authenticated;

commit;
