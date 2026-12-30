-- Los delivery también cobran sueldo: se les pone en Empleados, salen en la nómina y cuentan en los gastos.
-- No marcan asistencia, así que se les paga la quincena completa, menos los días en que administración ponga que faltaron.
-- Va después de 20261230030000_cancelled_code_message.sql. Se puede repetir sin problema.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

-- Todo el que trabaja en Winkel, menos el administrador principal.
create or replace function public.is_on_payroll(p_profile uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.profiles where id = p_profile and role in ('admin', 'seller', 'packer', 'delivery') and not is_owner);
$$;

-- Quien pasó a ser delivery deja de contar como remoto.
create or replace function public.remote_minutes(p_profile uuid, p_day date)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select minutes from public.staff_remote where profile_id = p_profile and starts <= p_day
    and not exists (select 1 from public.profiles where id = p_profile and role = 'delivery')
  order by starts desc limit 1;
$$;

-- Al delivery nunca se le pone una falta sola, porque no marca. Falta solo el día que administración lo corrigió así.
create or replace function public.attendance_days(p_profile uuid, p_from date, p_to date)
returns table (day date, state text, came_at timestamptz, lunch_out_at timestamptz, lunch_in_at timestamptz, left_at timestamptz,
  worked integer, late integer, lunch_over integer, early integer, missing integer, extra integer, note text, edited boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select marked.day, case when own.applies then case when own.missed then 'absent' else 'untracked' end else marked.state end,
    marked.came_at, marked.lunch_out_at, marked.lunch_in_at, marked.left_at, marked.worked, marked.late, marked.lunch_over, marked.early,
    case when own.applies then case when own.missed then own.full_day else 0 end else marked.missing end, marked.extra, marked.note, marked.edited
  from public.store_days(p_profile, p_from, p_to) marked
  cross join lateral (
    select marked.came_at is null and marked.state not in ('not_hired', 'closed') and exists (select 1 from public.profiles where id = p_profile and role = 'delivery') as applies,
      exists (select 1 from public.staff_attendance mark where mark.profile_id = p_profile and mark.day = marked.day and mark.edited_at is not null and not mark.excused) as missed,
      (select public.shift_minutes(extract(epoch from closes - opens) / 60, 0, lunch_minutes, 0) from public.attendance_settings) as full_day
  ) own
  where public.remote_minutes(p_profile, marked.day) is null
  union all
  select * from public.remote_days(p_profile, p_from, p_to)
  order by 1;
$$;

create or replace function public.admin_set_staff_pay(p_account uuid, p_biweekly numeric, p_hired date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_payroll_admin(p_account);
  if not public.is_on_payroll(p_account) then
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
        'has_face', face.descriptor is not null, 'face_photo', face.photo,
        'remote', public.remote_minutes(person.id, least(public.store_day(), public.period_end(p_starts))),
        'remote_days', (select coalesce(jsonb_agg(dates.day::date), '[]'::jsonb) from generate_series(p_starts::timestamp, public.period_end(p_starts)::timestamp, interval '1 day') as dates(day) where public.remote_minutes(person.id, dates.day::date) is not null)
      ) || coalesce(paid.summary, public.payroll_summary(person.id, p_starts)) order by person.full_name), '[]'::jsonb)
      from public.profiles person
      left join public.staff_pay pay on pay.profile_id = person.id
      left join public.staff_faces face on face.profile_id = person.id
      left join public.staff_payroll paid on paid.profile_id = person.id and paid.starts = p_starts
      where public.is_on_payroll(person.id) or paid.profile_id is not null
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
      where public.is_on_payroll(person.id)
    )
  );
end;
$$;

create or replace function public.payroll_cost(p_from date, p_to date)
returns table (paid numeric, unpaid numeric)
language sql
stable
security definer
set search_path = ''
as $$
  with halves as (
    select first::date as starts from generate_series(date_trunc('month', p_from::timestamp), date_trunc('month', p_to::timestamp), interval '1 month') first
    union all
    select first::date + 15 from generate_series(date_trunc('month', p_from::timestamp), date_trunc('month', p_to::timestamp), interval '1 month') first
  ),
  shares as (
    select starts, (least(public.period_end(starts), p_to, public.store_day()) - greatest(starts, p_from) + 1)::numeric / (public.period_end(starts) - starts + 1) as share
    from halves
  ),
  owed as (
    select shares.share, payroll.paid_at is not null as is_paid,
      (coalesce(payroll.summary, public.payroll_summary(person.id, shares.starts)) ->> 'pay')::numeric as pay
    from shares
    cross join public.profiles person
    left join public.staff_payroll payroll on payroll.profile_id = person.id and payroll.starts = shares.starts
    where shares.share > 0 and (payroll.profile_id is not null or public.is_on_payroll(person.id))
  )
  select coalesce(round(sum(pay * share) filter (where is_paid), 2), 0), coalesce(round(sum(pay * share) filter (where not is_paid), 2), 0) from owed;
$$;

revoke all on function public.is_on_payroll(uuid), public.remote_minutes(uuid, date), public.attendance_days(uuid, date, date), public.payroll_cost(date, date) from public, anon, authenticated;
revoke all on function public.admin_set_staff_pay(uuid, numeric, date), public.admin_payroll(date), public.admin_staff_files() from public, anon;
grant execute on function public.admin_set_staff_pay(uuid, numeric, date), public.admin_payroll(date), public.admin_staff_files() to authenticated;

commit;
notify pgrst, 'reload schema';
select 'LISTO: sueldo de los delivery' as resultado;
