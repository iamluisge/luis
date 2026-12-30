-- A quien se le olvidó marcar la salida, el sistema se la pone a la hora de salir de ese día (sin horas extras y sin descuento) solo cuando
-- vuelve y marca su llegada otro día. Antes no: puede estar trabajando horas extras y marcar más tarde. En ese momento, al administrador principal le llega un aviso con el día que se le olvidó y cuándo volvió.
-- Va después de 20261230000000_edit_my_account.sql. Se puede repetir sin problema.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

-- La salida la puso el sistema, no la persona.
alter table public.staff_attendance add column if not exists left_auto boolean not null default false;

-- "lunes 28 de diciembre".
create or replace function public.long_day(p_day date)
returns text
language sql
immutable
set search_path = ''
as $$
  select (array['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'])[extract(isodow from p_day)::integer] || ' ' || extract(day from p_day) || ' de '
    || (array['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'])[extract(month from p_day)::integer];
$$;
create or replace function public.day_clock(p_at timestamptz)
returns text
language sql
stable
set search_path = ''
as $$
  select to_char(p_at at time zone 'America/Santo_Domingo', 'FMHH12:MI') || case when extract(hour from p_at at time zone 'America/Santo_Domingo') < 12 then ' a. m.' else ' p. m.' end;
$$;

-- Cierra los días sin salida de quien ya volvió a marcar su llegada otro día. No toca lo que corrigió administración, lo ya pagado, los días en que la tienda no abre,
-- ni a quien salió a almorzar y no regresó: eso sigue siendo una falta.
create or replace function public.close_forgotten_exits(p_profile uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.staff_attendance mark set
    left_at = due.closing, left_auto = true,
    note = coalesce(mark.note, 'Olvidó marcar la salida: el sistema puso las ' || public.day_clock(due.closing))
  from (
    select open_day.profile_id, open_day.day, (open_day.day + coalesce(special.closes, config.closes)) at time zone 'America/Santo_Domingo' as closing
    from public.staff_attendance open_day
    cross join public.attendance_settings config
    left join public.closed_days special on special.day = open_day.day
    where open_day.day < public.store_day() and (p_profile is null or open_day.profile_id = p_profile)
      and extract(isodow from open_day.day) <= 5 and (special.day is null or special.closes is not null)
  ) due
  where mark.profile_id = due.profile_id and mark.day = due.day
    and exists (select 1 from public.staff_attendance later where later.profile_id = mark.profile_id and later.day > mark.day and later.came_at is not null)
    and mark.left_at is null and mark.came_at < due.closing and mark.edited_at is null
    and (mark.lunch_out_at is null or mark.lunch_in_at < due.closing)
    and public.remote_minutes(mark.profile_id, mark.day) is null
    and not exists (select 1 from public.staff_payroll paid where paid.profile_id = mark.profile_id and mark.day between paid.starts and public.period_end(paid.starts));
end;
$$;

-- Un aviso por cada día olvidado, cuando la persona ya volvió a marcar.
create or replace function public.tell_forgotten_exits(p_profile uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  forgot record;
begin
  for forgot in
    select mark.profile_id, mark.day, mark.left_at, person.full_name, back.came_at
    from public.staff_attendance mark
    join public.profiles person on person.id = mark.profile_id
    cross join lateral (
      select later.came_at from public.staff_attendance later
      where later.profile_id = mark.profile_id and later.day > mark.day and later.came_at is not null order by later.day limit 1
    ) back
    where mark.left_auto and mark.edited_at is null and (p_profile is null or mark.profile_id = p_profile)
      and not exists (select 1 from public.owner_notices told where told.key = 'salida:' || mark.profile_id || ':' || mark.day)
    order by mark.day
  loop
    perform public.owner_notice('salida:' || forgot.profile_id || ':' || forgot.day,
      'A ' || forgot.full_name || ' se le olvidó marcar la salida el ' || public.long_day(forgot.day) || '. El sistema la puso a las ' || public.day_clock(forgot.left_at)
      || ', sin horas extras. Volvió a marcar su llegada el ' || public.long_day((forgot.came_at at time zone 'America/Santo_Domingo')::date) || ' a las ' || public.day_clock(forgot.came_at)
      || ' Si salió a otra hora, corrígelo en Personal → Pagos de nómina.');
  end loop;
end;
$$;

-- Al marcar la llegada. Si algo falla aquí, la llegada queda marcada igual.
create or replace function public.after_arrival()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    perform public.close_forgotten_exits(new.profile_id);
    perform public.tell_forgotten_exits(new.profile_id);
  exception when others then
    raise warning 'No se pudo cerrar la salida olvidada: %', sqlerrm;
  end;
  return null;
end;
$$;
drop trigger if exists after_arrival on public.staff_attendance;
create trigger after_arrival after update of came_at on public.staff_attendance
for each row when (old.came_at is null and new.came_at is not null and new.edited_at is null) execute function public.after_arrival();

-- Lo que administración corrige deja de ser del sistema.
create or replace function public.exit_corrected()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.left_at is distinct from old.left_at then
    new.left_auto := false;
    if new.note like 'Olvidó marcar la salida: el sistema puso las %' then
      new.note := 'Olvidó marcar la salida';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists exit_corrected on public.staff_attendance;
create trigger exit_corrected before update on public.staff_attendance
for each row when (old.left_auto and new.left_auto) execute function public.exit_corrected();

revoke all on function public.long_day(date), public.day_clock(timestamptz), public.close_forgotten_exits(uuid), public.tell_forgotten_exits(uuid), public.after_arrival(), public.exit_corrected() from public, anon, authenticated;

-- Los que ya estaban sin salida y ya volvieron.
select public.close_forgotten_exits();
select public.tell_forgotten_exits();

commit;
notify pgrst, 'reload schema';
select 'LISTO: salidas olvidadas' as resultado;
