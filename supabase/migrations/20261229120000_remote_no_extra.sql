-- A los empleados remotos no se les cuentan horas extras. Lo que trabajen de más solo repone lo que quedaron debiendo
-- otro día de la misma quincena.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

create or replace function public.period_start(p_day date)
returns date
language sql
immutable
set search_path = ''
as $$
  select date_trunc('month', p_day::timestamp)::date + case when extract(day from p_day) < 16 then 0 else 15 end;
$$;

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
    cross join generate_series(public.period_start(p_from)::timestamp, p_to::timestamp, interval '1 day') as dates(day)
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
  ), weighed as (
    select judged.*,
      case when judged.state = 'not_hired' then full_day when judged.state in ('absent', 'remote_short') then needed - judged.worked else 0 end as missing,
      case when judged.state = 'extra' then judged.worked when judged.state = 'remote_done' then judged.worked - needed else 0 end as surplus
    from judged where judged.state is not null
  ), summed as (
    select weighed.*, sum(case when weighed.state = 'not_hired' then 0 else weighed.missing end - surplus) over quincena as balance
    from weighed window quincena as (partition by public.period_start(weighed.day) order by weighed.day)
  ), floored as (
    -- Lo que sobra después de reponer no se cuenta: "excess" es todo lo que ha sobrado hasta ese día.
    select summed.*, least(0, min(summed.balance) over (partition by public.period_start(summed.day) order by summed.day)) as excess from summed
  ), repaid as (
    select floored.*, (floored.surplus - (coalesce(lag(floored.excess) over (partition by public.period_start(floored.day) order by floored.day), 0) - floored.excess))::integer as extra from floored
  )
  select repaid.day, repaid.state, repaid.started_at, null::timestamptz, null::timestamptz, case when repaid.day < public.store_day() then repaid.last_at end, repaid.worked, 0, 0, 0, repaid.missing,
    repaid.extra,
    repaid.note, repaid.edited
  from repaid where repaid.day >= p_from order by repaid.day;
$$;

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
  debt integer;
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

  -- Lo que debe de otros días de esta quincena: es lo único que puede reponer trabajando de más.
  select coalesce(sum(missing - extra) filter (where state <> 'not_hired'), 0)::integer into debt from public.remote_days(p_profile, public.period_start(today), today - 1) where day < today;

  answer := jsonb_strip_nulls(jsonb_build_object(
    'today', jsonb_build_object('seconds', floor(counted.seconds + extract(epoch from now() - counted.last_at)), 'needed', needed * 60, 'debt', greatest(0, debt) * 60), 'days', owed,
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
revoke all on function public.period_start(date), public.remote_days(uuid, date, date), public.remote_idle_check(uuid, boolean) from public, anon, authenticated;

commit;
select 'LISTO: remotos sin horas extras' as resultado;
