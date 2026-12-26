-- Winkel: la ruta de cada provincia y zona, y el costo de envío, como los indicó la administración.
-- Los clientes toman su ruta al registrarse, y los que ya tienen provincia cambian solos.
-- Va después de 20261226170000_dispatch.sql. Repetirlo vuelve a poner estas reglas y tarifas.
begin;

-- Vista y no tabla: al editor de Supabase le molestan las tablas que desaparecen al terminar.
create temporary view new_areas (province, zone, route) as values
  -- Provincias completas. Lo que no aparece más abajo sigue la ruta de su provincia.
  ('Pedernales', '', 'SUR 1'), ('Independencia', '', 'SUR 1'), ('Barahona', '', 'SUR 1'), ('Baoruco', '', 'SUR 1'),
  ('San Juan', '', 'SUR 2'), ('Elías Piña', '', 'SUR 2'),
  ('Azua', '', 'SUR 3'), ('Peravia', '', 'SUR 3'), ('San José de Ocoa', '', 'SUR 3'),
  ('San Cristóbal', '', 'SUR 4'),
  ('Santo Domingo', '', 'SANTO DOMINGO'), ('Distrito Nacional', '', 'SANTO DOMINGO'),
  ('Monte Plata', '', 'MONTE PLATA'),
  ('San Pedro de Macorís', '', 'ESTE 1'), ('Hato Mayor', '', 'ESTE 1'),
  ('La Romana', '', 'ESTE 2'), ('El Seibo', '', 'ESTE 2'),
  ('La Altagracia', '', 'LA ALTAGRACIA 1'),
  ('Samaná', '', 'SAMANA'),
  ('María Trinidad Sánchez', '', 'NAGUA ETC'),
  ('Monseñor Nouel', '', 'CIBAO'), ('Sánchez Ramírez', '', 'CIBAO'),
  ('La Vega', '', 'LA VEGA 1'),
  ('Duarte', '', 'SAN FRANCISCO ETC'),
  ('Hermanas Mirabal', '', 'MOCA ETC'), ('Espaillat', '', 'MOCA ETC'),
  ('Santiago', '', 'SANTIAGO'),
  ('Santiago Rodríguez', '', 'LINEA NOROESTE 1'), ('Valverde', '', 'LINEA NOROESTE 1'),
  ('Dajabón', '', 'LINEA NOROESTE 2'), ('Monte Cristi', '', 'LINEA NOROESTE 2'),
  ('Puerto Plata', '', 'PUERTO PLATA 1'),
  -- Zonas que van en otra ruta, con sus distritos municipales.
  ('San José de Ocoa', 'Rancho Arriba', 'CIBAO'),
  ('Duarte', 'Castillo', 'NAGUA ETC'),
  ('La Vega', 'La Vega', 'LA VEGA 1'),
  ('La Vega', 'Constanza', 'LA VEGA 2'), ('La Vega', 'La Sabina', 'LA VEGA 2'), ('La Vega', 'Tireo', 'LA VEGA 2'),
  ('La Vega', 'Jarabacoa', 'LA VEGA 2'), ('La Vega', 'Buena Vista', 'LA VEGA 2'), ('La Vega', 'Manabao', 'LA VEGA 2'),
  ('Santiago', 'San José de las Matas', 'SANTIAGO 2'), ('Santiago', 'El Rubio', 'SANTIAGO 2'),
  ('Santiago', 'La Cuesta', 'SANTIAGO 2'), ('Santiago', 'Las Placetas', 'SANTIAGO 2'),
  ('Santiago', 'Jánico', 'SANTIAGO 2'), ('Santiago', 'Juncalito', 'SANTIAGO 2'), ('Santiago', 'El Caimito', 'SANTIAGO 2'),
  ('Santiago', 'Sabana Iglesia', 'SANTIAGO 2'),
  ('Santiago', 'Bisonó (Navarrete)', 'LINEA NOROESTE 1'), ('Santiago', 'Villa González', 'LINEA NOROESTE 1'),
  ('Santiago', 'El Limón', 'LINEA NOROESTE 1'), ('Santiago', 'Palmar Arriba', 'LINEA NOROESTE 1'),
  ('Santiago', 'La Cumbre', 'PUERTO PLATA 2'), ('Puerto Plata', 'La Cumbre', 'PUERTO PLATA 2'),
  ('Puerto Plata', 'Villa Montellano', 'PUERTO PLATA 2'), ('Puerto Plata', 'Sosúa', 'PUERTO PLATA 2'),
  ('Puerto Plata', 'Cabarete', 'PUERTO PLATA 2'), ('Puerto Plata', 'Sabaneta de Yásica', 'PUERTO PLATA 2'),
  ('María Trinidad Sánchez', 'Nagua', 'NAGUA ETC'),
  ('María Trinidad Sánchez', 'Río San Juan', 'PUERTO PLATA 2'),
  ('Espaillat', 'Gaspar Hernández', 'PUERTO PLATA 2'), ('Espaillat', 'Joba Arriba', 'PUERTO PLATA 2'),
  ('Espaillat', 'Veragua', 'PUERTO PLATA 2'), ('Espaillat', 'Villa Magante', 'PUERTO PLATA 2'),
  ('El Seibo', 'Miches', 'MICHES'), ('El Seibo', 'El Cedro', 'MICHES'), ('El Seibo', 'La Gina', 'MICHES'),
  ('Hato Mayor', 'Sabana de la Mar', 'MICHES'), ('Hato Mayor', 'Elupina Cordero de las Cañitas', 'MICHES'),
  ('La Altagracia', 'Higüey', 'LA ALTAGRACIA 1'), ('La Altagracia', 'San Rafael del Yuma', 'LA ALTAGRACIA 1'),
  ('La Altagracia', 'La Otra Banda', 'LA ALTAGRACIA 1'),
  ('La Altagracia', 'Bávaro', 'LA ALTAGRACIA 2'), ('La Altagracia', 'Verón', 'LA ALTAGRACIA 2'), ('La Altagracia', 'Punta Cana', 'LA ALTAGRACIA 2'),
  ('La Altagracia', 'Las Lagunas de Nisibón', 'MICHES');

-- Si una ruta cambió de nombre o está desactivada, no se aplica nada.
do $$
declare
  missing text;
begin
  select string_agg(distinct area.route, ', ') into missing
  from new_areas area
  where not exists (select 1 from public.delivery_routes route where route.name = area.route and route.is_active);
  if missing is not null then
    raise exception 'No se aplicó nada. Faltan o están desactivadas estas rutas: %', missing;
  end if;
end;
$$;

delete from public.delivery_route_areas old using new_areas area
where public.normalize_place(old.province) = public.normalize_place(area.province)
  and public.normalize_place(old.sector) = public.normalize_place(area.zone);
insert into public.delivery_route_areas (province, sector, route_id)
select area.province, area.zone, route.id
from new_areas area join public.delivery_routes route on route.name = area.route;

-- Envío: RD$390 en todo el país y RD$250 en la ruta SANTIAGO. Reemplaza las tarifas anteriores.
delete from public.delivery_rates where true;
insert into public.delivery_rates (province, sector, amount) values ('', '', 390), ('Santiago', '', 250);
insert into public.delivery_rates (province, sector, amount)
select province, zone, 390 from new_areas
where province = 'Santiago' and zone <> '' and route <> 'SANTIAGO';

drop view new_areas;

commit;
-- Clientes por ruta, para revisar cómo quedó.
select route.name as ruta, count(customer.id) as clientes
from public.delivery_routes route left join public.customers customer on customer.route_id = route.id
group by route.name order by route.name;
