-- Si alguien sale a almorzar y 30 minutos después de su hora de volver no ha marcado el regreso, se le avisa al administrador principal: en Novedades y por WhatsApp, una sola vez al día por persona.
-- Va después de 20261230150000_count_with_carts.sql. Se puede repetir sin problema.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

create or replace function public.lunches_late()
returns table (profile_id uuid, day date, name text, out_at timestamptz, due_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select mark.profile_id, mark.day, person.full_name, mark.lunch_out_at, mark.lunch_out_at + config.lunch_minutes * interval '1 minute'
  from public.staff_attendance mark
  join public.profiles person on person.id = mark.profile_id
  cross join public.attendance_settings config
  where mark.day = public.store_day() and mark.lunch_in_at is null and mark.left_at is null and not mark.excused
    and person.role <> 'customer'
    and now() >= mark.lunch_out_at + (config.lunch_minutes + 30) * interval '1 minute'
    and not exists (select 1 from public.owner_notices told where told.key = 'almuerzo:' || mark.profile_id || ':' || mark.day);
$$;

-- La misma tarea de cada minuto: el recordatorio al empleado y, ahora, el aviso al administrador principal.
create or replace function public.lunch_tick()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  ping uuid;
begin
  if exists (select 1 from public.lunches_ending()) or exists (select 1 from public.lunches_late()) then
    insert into public.notice_pings default values returning id into ping;
    perform net.http_post(url := 'https://www.winkel.com.do/api/lunch-reminders', body := '{}'::jsonb,
      headers := jsonb_build_object('Content-Type', 'application/json', 'X-Winkel-Ping', ping), timeout_milliseconds := 55000);
  end if;
end;
$$;
revoke all on function public.lunches_late(), public.lunch_tick() from public, anon, authenticated;
grant execute on function public.lunches_late() to service_role;

commit;
notify pgrst, 'reload schema';
select 'LISTO: aviso cuando alguien no regresa del almuerzo' as resultado;
