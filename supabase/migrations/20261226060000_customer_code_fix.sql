-- Corrige la numeración de clientes: Supabase rechaza un UPDATE sin WHERE.
-- Añade las rutas de La Vega y Nagua para los clientes nuevos.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run una sola vez.
begin;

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
    update public.customer_code_counter set last_number = last_number + 1 where id
    returning last_number into number;
    new.code := 'WIN-' || lpad(number::text, greatest(5, length(number::text)), '0');
  else
    new.code := old.code;
  end if;
  new.first_name := trim(new.first_name);
  new.last_name := nullif(trim(new.last_name), '');
  new.phone := nullif(trim(new.phone), '');
  new.province := nullif(trim(new.province), '');
  new.municipality := nullif(trim(new.municipality), '');
  new.sector := nullif(trim(new.sector), '');
  new.address := nullif(trim(new.address), '');
  if new.phone is not null and new.last_name is not null and new.province is not null
    and new.municipality is not null and new.sector is not null and new.address is not null then
    new.import_note := null;
  end if;
  new.route_id := public.customer_route(new.province, new.municipality, new.imported_route_id);
  new.search_text := public.normalize_place(
    concat_ws(' ', new.code, new.legacy_code, new.first_name, new.last_name, new.phone,
      new.province, new.municipality, new.sector, new.import_note)
  );
  return new;
end;
$$;

insert into public.delivery_route_areas (province, sector, route_id)
select area.province, area.zone, route.id
from (values
  ('La Vega', 'La Vega', 'LA VEGA 1'),
  ('La Vega', 'Constanza', 'LA VEGA 2'),
  ('La Vega', 'Jarabacoa', 'LA VEGA 2'),
  ('María Trinidad Sánchez', 'Nagua', 'NAGUA ETC')
) as area(province, zone, route)
join public.delivery_routes route on route.name = area.route
on conflict do nothing;

commit;
