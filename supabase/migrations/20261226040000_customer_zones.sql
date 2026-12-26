-- Municipio o zona del cliente: junto con la provincia decide su ruta.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run una sola vez.
begin;

alter table public.customers add column municipality text;
update public.customers set municipality = sector;
alter table public.customers
  alter column municipality set not null,
  add check (length(trim(municipality)) between 2 and 80);
grant insert (municipality), update (municipality) on public.customers to authenticated;

-- En delivery_route_areas, "sector" es el municipio o zona de la lista.
create or replace function public.prepare_customer()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  number integer;
begin
  if tg_op = 'INSERT' then
    update public.customer_code_counter set last_number = last_number + 1
    returning last_number into number;
    new.code := 'WIN-' || lpad(number::text, greatest(5, length(number::text)), '0');
  else
    new.code := old.code;
  end if;
  new.first_name := trim(new.first_name);
  new.last_name := trim(new.last_name);
  new.municipality := trim(new.municipality);
  new.sector := trim(new.sector);
  new.address := trim(new.address);
  new.route_id := public.resolve_delivery_route(new.province, new.municipality);
  new.search_text := public.normalize_place(
    concat_ws(' ', new.code, new.first_name, new.last_name, new.phone, new.province, new.municipality, new.sector)
  );
  return new;
end;
$$;

create or replace function public.reassign_customer_routes()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.customers
  set province = province
  where route_id is distinct from public.resolve_delivery_route(province, municipality);
  return null;
end;
$$;

create or replace function public.create_customer_for_verified_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  data jsonb := new.raw_user_meta_data;
  customer_phone text := public.dominican_phone(data ->> 'phone');
begin
  if new.email_confirmed_at is null or customer_phone is null or data ->> 'province' is null then
    return new;
  end if;
  if exists (select 1 from public.customers where profile_id = new.id) then
    return new;
  end if;
  update public.customers set profile_id = new.id
  where phone = customer_phone and profile_id is null;
  if not found then
    insert into public.customers (first_name, last_name, phone, province, municipality, sector, address, profile_id, created_by)
    values (
      data ->> 'first_name', data ->> 'last_name', customer_phone,
      data ->> 'province', coalesce(data ->> 'municipality', data ->> 'sector'),
      data ->> 'sector', data ->> 'address', new.id, new.id
    );
  end if;
  return new;
exception when others then
  -- Un dato incorrecto no debe impedir que la persona verifique su cuenta.
  raise warning 'No se pudo crear el cliente de la cuenta %: %', new.id, sqlerrm;
  return new;
end;
$$;

-- La administración decide desde el panel la ruta de cada zona.
grant select on public.delivery_route_areas to authenticated;
create policy "Admin reads route areas" on public.delivery_route_areas for select to authenticated
  using ((select public.has_admin_role()));

-- Zona vacía: toda la provincia. Sin ruta: se quita la regla.
create or replace function public.admin_set_route_area(p_province text, p_sector text, p_route uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  delete from public.delivery_route_areas
  where public.normalize_place(province) = public.normalize_place(p_province)
    and public.normalize_place(sector) = public.normalize_place(p_sector);
  if p_route is not null then
    insert into public.delivery_route_areas (province, sector, route_id)
    values (trim(p_province), trim(coalesce(p_sector, '')), p_route);
  end if;
end;
$$;
revoke all on function public.admin_set_route_area(text, text, uuid) from public, anon;
grant execute on function public.admin_set_route_area(text, text, uuid) to authenticated;

insert into public.delivery_route_areas (province, sector, route_id)
select 'La Altagracia', area.zone, route.id
from (values
  ('Higüey', 'LA ALTAGRACIA 1'),
  ('San Rafael del Yuma', 'LA ALTAGRACIA 1'),
  ('Bávaro', 'LA ALTAGRACIA 2'),
  ('Verón', 'LA ALTAGRACIA 2'),
  ('Punta Cana', 'LA ALTAGRACIA 2'),
  ('Las Lagunas de Nisibón', 'MICHES')
) as area(zone, route)
join public.delivery_routes route on route.name = area.route
on conflict do nothing;

commit;
