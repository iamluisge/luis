-- Quién tiene el sistema abierto ahora mismo, para que en Asistencia "Trabajando" sea solo quien está dentro.
-- Va después de 20261230170000_errand_closes_session.sql. Se puede repetir sin problema.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

create table if not exists public.staff_online (
  profile_id uuid primary key references public.profiles(id) on delete cascade,
  seen_at timestamptz not null default now()
);
alter table public.staff_online enable row level security;
revoke all on public.staff_online from public, anon, authenticated;

-- El panel lo dice cada 45 segundos mientras está abierto, y también al cerrar la sesión.
create or replace function public.staff_here(p_here boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me constant uuid := (select auth.uid());
begin
  if me is null or not public.works_in_store(me) then
    return;
  end if;
  if p_here then
    insert into public.staff_online (profile_id) values (me) on conflict (profile_id) do update set seen_at = now();
  else
    delete from public.staff_online where profile_id = me;
  end if;
end;
$$;

-- "online": con la sesión abierta. "errands": quien está fuera de la computadora, y qué hace.
create or replace function public.admin_online()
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
    'online', (select coalesce(jsonb_agg(profile_id), '[]'::jsonb) from public.staff_online where seen_at > now() - interval '150 seconds'),
    'errands', (select coalesce(jsonb_object_agg(profile_id, note), '{}'::jsonb) from public.staff_errands where day = public.store_day() and ended_at is null)
  );
end;
$$;

revoke all on function public.staff_here(boolean), public.admin_online() from public, anon;
grant execute on function public.staff_here(boolean), public.admin_online() to authenticated;

commit;
notify pgrst, 'reload schema';
select 'LISTO: quién está conectado ahora' as resultado;
