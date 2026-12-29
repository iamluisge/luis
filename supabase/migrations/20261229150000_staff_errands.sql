-- Un administrador pone a un empleado «fuera de la computadora» (recolectando, organizando o recibiendo mercancía…):
-- mientras tanto Winky no le pregunta ni se le descuenta nada. Al reintegrarse, el administrador vuelve a activar a Winky.
begin;

create table if not exists public.staff_errands (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  day date not null default public.store_day(),
  note text not null check (length(note) between 3 and 120),
  started_at timestamptz not null default now(),
  started_by uuid references public.profiles(id) on delete set null,
  ended_at timestamptz,
  ended_by uuid references public.profiles(id) on delete set null
);
create unique index if not exists staff_errands_open on public.staff_errands (profile_id, day) where ended_at is null;
create index if not exists staff_errands_day on public.staff_errands (day);
alter table public.staff_errands enable row level security;
revoke all on public.staff_errands from public, anon, authenticated;

-- Solo vale el mismo día: si a alguien se le olvida reactivarla, Winky vuelve sola al día siguiente.
create or replace function public.open_errand(p_profile uuid)
returns public.staff_errands
language sql
stable
security definer
set search_path = ''
as $$
  select errand from public.staff_errands errand where profile_id = p_profile and day = public.store_day() and ended_at is null limit 1;
$$;

-- Nadie se pone la pausa a sí mismo. Quien trabaja remoto no la usa: su tiempo solo cuenta en el sistema.
create or replace function public.admin_start_errand(p_account uuid, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_payroll_admin(p_account);
  if not public.works_in_store(p_account) or public.remote_minutes(p_account, public.store_day()) is not null then
    raise exception 'ACCOUNT_NOT_ELIGIBLE' using errcode = '22023';
  end if;
  if length(trim(coalesce(p_note, ''))) not between 3 and 120 then
    raise exception 'NOTE_REQUIRED' using errcode = '22023';
  end if;
  insert into public.staff_errands (profile_id, note, started_by) values (p_account, trim(p_note), (select auth.uid()))
  on conflict (profile_id, day) where ended_at is null do update set note = excluded.note;
  -- Si Winky estaba preguntando en ese momento, la respuesta es esta. Si ya se había cerrado la sesión, el descuento para aquí.
  update public.staff_idle set answered_at = now(), answer = trim(p_note)
  where profile_id = p_account and answered_at is null and returned_at is null and asked_at > now() - interval '1 minute';
  update public.staff_idle set returned_at = now()
  where profile_id = p_account and answered_at is null and returned_at is null;
end;
$$;

create or replace function public.admin_end_errand(p_account uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_payroll_admin(p_account);
  update public.staff_errands set ended_at = now(), ended_by = (select auth.uid())
  where profile_id = p_account and day = public.store_day() and ended_at is null;
  -- Al reintegrarse tiene otra vez sus cinco minutos completos.
  if found then
    perform public.staff_worked(p_account, false);
  end if;
end;
$$;

-- Lo de hoy: quién está fuera de la computadora y lo que ya terminó.
create or replace function public.admin_errands()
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
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', person.id, 'name', person.full_name, 'role', person.role, 'errands', (
      select coalesce(jsonb_agg(jsonb_build_object('id', errand.id, 'note', errand.note, 'started_at', errand.started_at, 'ended_at', errand.ended_at, 'by', starter.full_name) order by errand.started_at desc), '[]'::jsonb)
      from public.staff_errands errand left join public.profiles starter on starter.id = errand.started_by
      where errand.profile_id = person.id and errand.day = public.store_day()
    )) order by person.full_name)
    from public.profiles person
    where public.works_in_store(person.id) and person.id <> (select auth.uid()) and public.remote_minutes(person.id, public.store_day()) is null
  ), '[]'::jsonb);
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
  errand public.staff_errands;
begin
  if me is not null and public.works_in_store(me) then
    if public.remote_minutes(me, public.store_day()) is not null then
      return public.remote_idle_check(me, p_ask);
    end if;
    errand := public.open_errand(me);
    if errand.id is not null then
      return (coalesce(public.store_idle_check(false), '{}'::jsonb) - 'due' - 'id' - 'waited') || jsonb_build_object('errand', jsonb_build_object('note', errand.note, 'since', errand.started_at));
    end if;
  end if;
  return public.store_idle_check(p_ask);
end;
$$;

revoke all on function public.open_errand(uuid) from public, anon, authenticated;
revoke all on function public.admin_start_errand(uuid, text), public.admin_end_errand(uuid), public.admin_errands(), public.staff_idle_check(boolean) from public, anon;
grant execute on function public.admin_start_errand(uuid, text), public.admin_end_errand(uuid), public.admin_errands(), public.staff_idle_check(boolean) to authenticated;

commit;
select 'LISTO: empleados fuera de la computadora' as resultado;
