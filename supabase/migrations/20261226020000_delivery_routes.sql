-- Rutas de entrega. La asignación por provincia y sector se agregará después.
-- Dajabón no tiene ruta propia: sus clientes van en LINEA NOROESTE 2.
create table if not exists public.delivery_routes (
  id uuid primary key default gen_random_uuid(),
  name text not null check (name = trim(name) and length(name) between 2 and 80),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create unique index if not exists delivery_routes_name_key
  on public.delivery_routes (lower(name));

alter table public.delivery_routes enable row level security;
revoke all on public.delivery_routes from anon, authenticated;
grant select, insert (name), update (name, is_active) on public.delivery_routes to authenticated;

drop policy if exists "Staff reads delivery routes" on public.delivery_routes;
create policy "Staff reads delivery routes"
  on public.delivery_routes for select to authenticated
  using (exists (
    select 1 from public.profiles
    where profiles.id = (select auth.uid()) and profiles.role <> 'customer'
  ));

drop policy if exists "Admins add delivery routes" on public.delivery_routes;
create policy "Admins add delivery routes"
  on public.delivery_routes for insert to authenticated
  with check ((select public.has_admin_role()));

drop policy if exists "Admins update delivery routes" on public.delivery_routes;
create policy "Admins update delivery routes"
  on public.delivery_routes for update to authenticated
  using ((select public.has_admin_role()))
  with check ((select public.has_admin_role()));

-- Solo la primera vez, para no recrear rutas que después se renombren.
insert into public.delivery_routes (name)
select route.name
from unnest(array[
  'CIBAO', 'ESTE 1', 'ESTE 2', 'LA ALTAGRACIA 1', 'LA ALTAGRACIA 2',
  'LA VEGA 1', 'LA VEGA 2', 'LINEA NOROESTE 1', 'LINEA NOROESTE 2', 'MICHES',
  'MOCA ETC', 'MONTE PLATA', 'NAGUA', 'NAGUA ETC', 'PUERTO PLATA 1',
  'PUERTO PLATA 2', 'SAMANA', 'SAN FRANCISCO ETC',
  'SAN JOSE SABANA IGLESIA JANICO', 'SANTIAGO', 'SANTO DOMINGO', 'SIN RUTA',
  'SUR 1', 'SUR 2', 'SUR 3', 'SUR 4'
]) as route(name)
where not exists (select 1 from public.delivery_routes);
