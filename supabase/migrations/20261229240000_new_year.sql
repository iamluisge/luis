-- Winky felicita el Año Nuevo 2027: una sola vez a cada cuenta, de clientes y del equipo, del 1 al 10 de enero.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

create table if not exists public.new_year_seen (
  profile_id uuid primary key references public.profiles(id) on delete cascade,
  seen_at timestamptz not null default now()
);
alter table public.new_year_seen enable row level security;
revoke all on public.new_year_seen from public, anon, authenticated;

-- Las fechas son las de aquí, no las del teléfono de cada quien.
create or replace function public.new_year_pending()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (now() at time zone 'America/Santo_Domingo')::date between date '2027-01-01' and date '2027-01-10'
    and exists (select 1 from public.profiles where id = (select auth.uid()))
    and not exists (select 1 from public.new_year_seen where profile_id = (select auth.uid()));
$$;

create or replace function public.mark_new_year_seen()
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.new_year_seen (profile_id) select id from public.profiles where id = (select auth.uid()) on conflict do nothing;
$$;
revoke all on function public.new_year_pending(), public.mark_new_year_seen() from public, anon;
grant execute on function public.new_year_pending(), public.mark_new_year_seen() to authenticated;

commit;
notify pgrst, 'reload schema';
select 'LISTO: saludo de Año Nuevo' as resultado;
