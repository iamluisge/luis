-- Paquetes con su propio código de barra, entrega de los pedidos al delivery con su firma,
-- y calendario de las rutas. Va después de 20261226160000_deliveries.sql.
begin;

-- Paquetes ------------------------------------------------------------------------
-- Cada hoja de embalaje tiene su código (EAN-13 interno, empieza por 21).
create sequence public.package_barcode_seq;
revoke all on sequence public.package_barcode_seq from public, anon, authenticated;

create table public.order_packages (
  order_id uuid not null references public.customer_orders(id) on delete cascade,
  position integer not null check (position between 1 and 200),
  barcode text not null unique default public.ean13('21' || lpad(nextval('public.package_barcode_seq')::text, 10, '0')),
  -- Leído al entregárselo al delivery que tiene el pedido.
  scanned_at timestamptz,
  scanned_by uuid references public.profiles(id) on delete set null,
  primary key (order_id, position)
);
alter table public.order_packages enable row level security;
revoke all on public.order_packages from anon, authenticated;
grant select on public.order_packages to authenticated;
create policy "Staff reads packages" on public.order_packages for select to authenticated
  using ((select public.has_staff_role(array['admin', 'seller', 'packer'])));

-- Vacío mientras el delivery no ha firmado que lo recibió.
alter table public.customer_orders add column dispatched_at timestamptz;

create function public.reset_order_dispatch()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.dispatched_at := null;
  return new;
end;
$$;
revoke all on function public.reset_order_dispatch() from public, anon, authenticated;
-- Otro delivery, o un pedido que se vuelve a preparar: hay que entregarlo otra vez.
create trigger reset_dispatch_on_change
  before update on public.customer_orders
  for each row when (new.assigned_to is distinct from old.assigned_to or (old.status = 'packed' and new.status = 'preparing'))
  execute function public.reset_order_dispatch();

create function public.sync_order_packages()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'packed' and old.status <> 'packed' then
    delete from public.order_packages where order_id = new.id;
    insert into public.order_packages (order_id, position)
    select new.id, place from generate_series(1, new.packages) place order by place;
  elsif new.status = 'preparing' and old.status = 'packed' then
    delete from public.order_packages where order_id = new.id;
  elsif new.assigned_to is distinct from old.assigned_to or (new.dispatched_at is null and old.dispatched_at is not null) then
    update public.order_packages set scanned_at = null, scanned_by = null where order_id = new.id;
  end if;
  return null;
end;
$$;
revoke all on function public.sync_order_packages() from public, anon, authenticated;
create trigger sync_packages_after_order
  after update on public.customer_orders
  for each row execute function public.sync_order_packages();

-- Entrega al delivery ---------------------------------------------------------------
-- Lo que firmó: "orders" guarda la lista tal como era ese día.
create table public.delivery_dispatches (
  id uuid primary key default gen_random_uuid(),
  number bigint generated always as identity,
  driver_id uuid references public.profiles(id) on delete set null,
  driver_name text not null,
  orders jsonb not null,
  signature text not null unique,
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null,
  created_by_name text
);
create index delivery_dispatches_driver_idx on public.delivery_dispatches (driver_id, number desc);
alter table public.delivery_dispatches enable row level security;
revoke all on public.delivery_dispatches from anon, authenticated;

-- Cada delivery con lo que falta por entregarle.
create function public.dispatch_drivers()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin', 'packer']);
  return (
    select coalesce(jsonb_agg(jsonb_build_object('id', driver.id, 'name', driver.full_name, 'orders', (
      select count(*) from public.customer_orders placed
      where placed.assigned_to = driver.id and placed.dispatched_at is null
        and placed.status in ('confirmed', 'collecting', 'preparing', 'packed')
    )) order by driver.full_name), '[]'::jsonb)
    from public.profiles driver where driver.role = 'delivery'
  );
end;
$$;
revoke all on function public.dispatch_drivers() from public, anon;
grant execute on function public.dispatch_drivers() to authenticated;

-- Los pedidos de un delivery que todavía están en la tienda y lo último que firmó.
create function public.dispatch_report(p_driver uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin', 'packer']);
  return jsonb_build_object(
    'orders', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', placed.id, 'number', placed.number, 'status', placed.status, 'units', placed.units,
        'customer', concat_ws(' ', customer.first_name, customer.last_name),
        'place', case when placed.delivery_address is not null then placed.delivery_municipality else customer.municipality end,
        'route', coalesce(route.name, 'SIN RUTA'),
        'packages', (
          select coalesce(jsonb_agg(jsonb_build_object('position', package.position, 'barcode', package.barcode, 'scanned', package.scanned_at is not null) order by package.position), '[]'::jsonb)
          from public.order_packages package where package.order_id = placed.id
        )
      ) order by route.name nulls last, placed.number), '[]'::jsonb)
      from public.customer_orders placed
      join public.customers customer on customer.id = placed.customer_id
      left join public.delivery_routes route on route.id = case
        when placed.delivery_address is not null then placed.delivery_route_id else customer.route_id end
      where placed.assigned_to = p_driver and placed.dispatched_at is null
        and placed.status in ('confirmed', 'collecting', 'preparing', 'packed')
    ),
    'dispatches', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', recent.id, 'number', recent.number, 'driver_name', recent.driver_name, 'orders', recent.orders,
        'signature', case when (select public.has_admin_role()) then recent.signature end,
        'created_at', recent.created_at, 'created_by_name', recent.created_by_name
      ) order by recent.number desc), '[]'::jsonb)
      from (select * from public.delivery_dispatches where driver_id = p_driver order by number desc limit 30) recent
    )
  );
end;
$$;
revoke all on function public.dispatch_report(uuid) from public, anon;
grant execute on function public.dispatch_report(uuid) to authenticated;

-- Cada lectura marca un paquete. El detalle del error dice de quién es, si es de otro.
create function public.scan_package(p_driver uuid, p_barcode text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  package public.order_packages;
  placed public.customer_orders;
begin
  perform public.require_order_staff(array['admin', 'packer']);
  select * into package from public.order_packages where barcode = trim(p_barcode);
  if package.order_id is null then
    raise exception 'PACKAGE_NOT_FOUND' using errcode = '22023';
  end if;
  select * into placed from public.customer_orders where id = package.order_id for update;
  if placed.assigned_to is distinct from p_driver then
    raise exception 'OTHER_DRIVER' using errcode = '22023',
      detail = format('Pedido %s: %s', placed.number, coalesce(placed.assigned_name, 'sin delivery'));
  end if;
  if placed.status <> 'packed' or placed.dispatched_at is not null then
    raise exception 'WRONG_STATUS' using errcode = '22023';
  end if;
  update public.order_packages set scanned_at = now(), scanned_by = (select auth.uid())
  where barcode = package.barcode and scanned_at is null;
  if not found then
    raise exception 'ALREADY_SCANNED' using errcode = '22023';
  end if;
  return jsonb_build_object('order_id', placed.id, 'number', placed.number, 'position', package.position);
end;
$$;
revoke all on function public.scan_package(uuid, text) from public, anon;
grant execute on function public.scan_package(uuid, text) to authenticated;

-- El delivery firma que recibió esos pedidos, con todos sus paquetes leídos.
create function public.close_dispatch(p_driver uuid, p_orders uuid[], p_signature text)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  found_orders integer;
  dispatch_number bigint;
begin
  perform public.require_order_staff(array['admin', 'packer']);
  perform 1 from public.customer_orders where id = any (p_orders) order by id for update;
  select count(*) into found_orders from public.customer_orders
  where id = any (p_orders) and assigned_to = p_driver and status = 'packed' and dispatched_at is null;
  if found_orders = 0 or found_orders is distinct from cardinality(p_orders) then
    raise exception 'WRONG_STATUS' using errcode = '22023';
  end if;
  if exists (select 1 from public.order_packages where order_id = any (p_orders) and scanned_at is null) then
    raise exception 'DISPATCH_INCOMPLETE' using errcode = '22023';
  end if;
  perform public.check_proof(p_signature);
  insert into public.delivery_dispatches (driver_id, driver_name, orders, signature, created_by, created_by_name)
  select p_driver, (select full_name from public.profiles where id = p_driver),
    jsonb_agg(jsonb_build_object(
      'number', placed.number, 'customer', concat_ws(' ', customer.first_name, customer.last_name), 'packages', placed.packages
    ) order by placed.number),
    p_signature, (select auth.uid()), (select full_name from public.profiles where id = (select auth.uid()))
  from public.customer_orders placed
  join public.customers customer on customer.id = placed.customer_id
  where placed.id = any (p_orders)
  returning number into dispatch_number;
  update public.customer_orders set dispatched_at = now() where id = any (p_orders);
  return dispatch_number;
end;
$$;
revoke all on function public.close_dispatch(uuid, uuid[], text) from public, anon;
grant execute on function public.close_dispatch(uuid, uuid[], text) to authenticated;

-- Calendario de rutas ----------------------------------------------------------------
-- Qué días de la semana se confirman los pedidos de cada ruta (0 es domingo).
create table public.route_days (
  route_id uuid not null references public.delivery_routes(id) on delete cascade,
  weekday smallint not null check (weekday between 0 and 6),
  primary key (route_id, weekday)
);
alter table public.route_days enable row level security;
revoke all on public.route_days from anon, authenticated;
grant select, insert, delete on public.route_days to authenticated;
create policy "Staff reads route days" on public.route_days for select to authenticated
  using ((select public.has_staff_role(array['admin', 'seller', 'packer', 'delivery'])));
create policy "Admins add route days" on public.route_days for insert to authenticated
  with check ((select public.has_admin_role()));
create policy "Admins remove route days" on public.route_days for delete to authenticated
  using ((select public.has_admin_role()));

insert into public.route_days (route_id, weekday)
select route.id, planned.weekday
from (values
  (1, 'SAN FRANCISCO ETC'), (1, 'MOCA ETC'), (1, 'SANTIAGO'), (1, 'SANTIAGO 2'), (1, 'LINEA NOROESTE 1'), (1, 'LINEA NOROESTE 2'),
  (4, 'LA VEGA 1'), (4, 'LA VEGA 2'), (4, 'CIBAO'), (4, 'SUR 1'), (4, 'SUR 2'), (4, 'SUR 3'), (4, 'SUR 4'),
  (4, 'PUERTO PLATA 1'), (4, 'PUERTO PLATA 2'), (4, 'SAMANA'), (4, 'NAGUA ETC'), (4, 'NAGUA'),
  (5, 'SANTIAGO'), (5, 'SANTIAGO 2'), (5, 'ESTE 1'), (5, 'ESTE 2'), (5, 'LA ALTAGRACIA 1'), (5, 'LA ALTAGRACIA 2'), (5, 'SANTO DOMINGO'), (5, 'MONTE PLATA'), (5, 'MICHES')
) planned(weekday, name)
join public.delivery_routes route on route.name = planned.name;

-- Zonas que ya tienen ruta decidida. Lo que administración haya puesto antes se respeta.
insert into public.delivery_route_areas (province, sector, route_id)
select area.province, area.zone, route.id
from (values
  ('Santiago', 'San José de las Matas', 'SANTIAGO 2'),
  ('Santiago', 'Jánico', 'SANTIAGO 2'),
  ('Santiago', 'Sabana Iglesia', 'SANTIAGO 2'),
  ('Hermanas Mirabal', '', 'MOCA ETC'),
  ('Monte Plata', '', 'MONTE PLATA')
) as area(province, zone, route)
join public.delivery_routes route on route.name = area.route
on conflict do nothing;

create function public.store_day()
returns date
language sql
stable
set search_path = ''
as $$
  select (now() at time zone 'America/Santo_Domingo')::date;
$$;
revoke all on function public.store_day() from public, anon, authenticated;

-- Qué días se entrega en cada provincia. "sector" es un municipio con días distintos, como Miches.
create table public.delivery_days (
  province text not null check (length(trim(province)) between 2 and 80),
  sector text not null default '',
  weekday smallint not null check (weekday between 0 and 6)
);
create unique index delivery_days_place_key
  on public.delivery_days (public.normalize_place(province), public.normalize_place(sector), weekday);
alter table public.delivery_days enable row level security;
revoke all on public.delivery_days from anon, authenticated;
grant select on public.delivery_days to authenticated;
create policy "Accounts read delivery days" on public.delivery_days for select to authenticated using (true);

insert into public.delivery_days (weekday, province, sector) values
  (1, 'Puerto Plata', ''), (1, 'Santiago', ''), (1, 'San Cristóbal', ''), (1, 'Peravia', ''), (1, 'San José de Ocoa', ''),
  (1, 'Azua', ''), (1, 'San Juan', ''), (1, 'Elías Piña', ''),
  (2, 'Samaná', ''), (2, 'María Trinidad Sánchez', ''), (2, 'Baoruco', ''), (2, 'Barahona', ''), (2, 'Pedernales', ''), (2, 'Independencia', ''),
  (3, 'Monseñor Nouel', ''), (3, 'Santo Domingo', ''), (3, 'Distrito Nacional', ''), (3, 'Monte Plata', ''), (3, 'Sánchez Ramírez', ''),
  (4, 'La Vega', ''), (4, 'Santiago', ''), (4, 'San Pedro de Macorís', ''), (4, 'Hato Mayor', ''), (4, 'El Seibo', ''), (4, 'La Romana', ''),
  (5, 'La Altagracia', ''), (5, 'El Seibo', 'Miches'), (5, 'Valverde', ''), (5, 'Santiago Rodríguez', ''), (5, 'Dajabón', ''), (5, 'Monte Cristi', ''),
  (6, 'Espaillat', ''), (6, 'Santiago', ''), (6, 'Duarte', ''), (6, 'Hermanas Mirabal', '');

-- Deja los días indicados; vacío quita los de ese lugar.
create function public.admin_set_delivery_days(p_province text, p_sector text, p_days integer[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin']);
  delete from public.delivery_days
  where public.normalize_place(province) = public.normalize_place(p_province)
    and public.normalize_place(sector) = public.normalize_place(coalesce(p_sector, ''));
  insert into public.delivery_days (province, sector, weekday)
  select distinct trim(p_province), trim(coalesce(p_sector, '')), day from unnest(p_days) day;
end;
$$;
revoke all on function public.admin_set_delivery_days(text, text, integer[]) from public, anon;
grant execute on function public.admin_set_delivery_days(text, text, integer[]) to authenticated;

create function public.delivery_days_of(p_province text, p_municipality text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(weekday order by weekday), '[]'::jsonb) from (
    select weekday, rank() over (order by sector = '') as priority from public.delivery_days
    where public.normalize_place(province) = public.normalize_place(p_province)
      and public.normalize_place(sector) in ('', public.normalize_place(p_municipality))
  ) found_days where priority = 1;
$$;
revoke all on function public.delivery_days_of(text, text) from public, anon, authenticated;

-- El primer día de entrega después de "p_after" en esa dirección; vacía, la del cliente.
create function public.next_delivery_day(p_province text, p_municipality text, p_customer uuid, p_after date)
returns date
language sql
stable
security definer
set search_path = ''
as $$
  select min(p_after + (day.value::integer - extract(dow from p_after)::integer + 6) % 7 + 1)
  from public.customers customer
  cross join lateral jsonb_array_elements_text(public.delivery_days_of(
    coalesce(p_province, customer.province), case when p_province is not null then p_municipality else customer.municipality end
  )) day
  where customer.id = p_customer;
$$;
revoke all on function public.next_delivery_day(text, text, uuid, date) from public, anon, authenticated;

-- Un pedido entra en la próxima confirmación de su ruta, contando hoy, y sale el primer día de
-- entrega después de ella. Finalizado después del día de confirmar, queda para la vuelta siguiente.
create function public.estimated_delivery(p_province text, p_municipality text, p_customer uuid, p_route uuid)
returns date
language sql
stable
security definer
set search_path = ''
as $$
  select public.next_delivery_day(p_province, p_municipality, p_customer, (
    select min(public.store_day() + (weekday - extract(dow from public.store_day())::integer + 7) % 7)
    from public.route_days where route_id = p_route
  ));
$$;
revoke all on function public.estimated_delivery(text, text, uuid, uuid) from public, anon, authenticated;

create function public.set_order_delivery_date()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.delivery_date := case when new.status = 'confirmed' and new.delivery_method = 'delivery' then
    public.estimated_delivery(new.delivery_province, new.delivery_municipality, new.customer_id, case
      when new.delivery_address is not null then new.delivery_route_id
      else (select route_id from public.customers where id = new.customer_id) end)
  end;
  return new;
end;
$$;
revoke all on function public.set_order_delivery_date() from public, anon, authenticated;
create trigger set_delivery_date_on_confirm
  before update on public.customer_orders
  for each row when (new.status is distinct from old.status and new.status in ('confirmed', 'reserved', 'payment_review'))
  execute function public.set_order_delivery_date();

-- Lo que verá el cliente antes de finalizar. Sin dirección, la de su cuenta.
create function public.my_delivery_date(p_province text default null, p_municipality text default null)
returns date
language sql
stable
security definer
set search_path = ''
as $$
  select public.estimated_delivery(p_province, p_municipality, id, case
    when p_province is not null then public.resolve_delivery_route(p_province, p_municipality) else route_id end)
  from public.customers where profile_id = (select auth.uid());
$$;
revoke all on function public.my_delivery_date(text, text) from public, anon;
grant execute on function public.my_delivery_date(text, text) to authenticated;

-- Cuándo se le escribió al cliente por su apartado: por vencer, o porque hoy se confirma su ruta.
alter table public.customer_orders
  add column due_contacted_at timestamptz,
  add column route_contacted_on date,
  -- Lo que contestó el cliente en el enlace del aviso de su ruta.
  add column route_reply text check (route_reply in ('yes', 'no', 'more')),
  add column route_reply_on date,
  add column route_reply_note text check (length(route_reply_note) <= 300);

-- Las rutas que se confirman hoy y a quién llamar: los clientes con un apartado abierto.
-- Como en los avisos de vencimiento, la vendedora recibe los suyos y los de la web.
create function public.preparing_today()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin', 'seller']);
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', route.id, 'name', route.name,
      'customers', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'order_id', placed.id, 'customer_id', customer.id, 'number', placed.number, 'units', placed.units, 'total', placed.total,
          'first_name', customer.first_name, 'name', concat_ws(' ', customer.first_name, customer.last_name), 'phone', customer.phone,
          'contacted', placed.route_contacted_on is not distinct from public.store_day(), 'public_token', placed.public_token,
          'reply', case when placed.route_reply_on = public.store_day() then placed.route_reply end,
          'reply_note', case when placed.route_reply_on = public.store_day() then placed.route_reply_note end,
          'delivery_days', public.delivery_days_of(
            case when placed.delivery_address is not null then placed.delivery_province else customer.province end,
            case when placed.delivery_address is not null then placed.delivery_municipality else customer.municipality end
          )
        ) order by customer.first_name, customer.last_name), '[]'::jsonb)
        from public.customer_orders placed
        join public.customers customer on customer.id = placed.customer_id
        where placed.status = 'reserved' and placed.units is not null
          and route.id = case when placed.delivery_address is not null then placed.delivery_route_id else customer.route_id end
          and ((select public.has_admin_role()) or placed.source = 'web' or placed.seller_id = (select auth.uid()))
      )
    ) order by route.name), '[]'::jsonb)
    from public.delivery_routes route
    where route.is_active and exists (
      select 1 from public.route_days planned
      where planned.route_id = route.id and planned.weekday = extract(dow from public.store_day())
    )
  );
end;
$$;
revoke all on function public.preparing_today() from public, anon;
grant execute on function public.preparing_today() to authenticated;

-- Los apartados con 7 días o más, los mismos que cuenta "order_counts".
create function public.due_orders()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin', 'seller']);
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'order_id', placed.id, 'customer_id', customer.id, 'number', placed.number, 'units', placed.units, 'total', placed.total,
      'first_name', customer.first_name, 'name', concat_ws(' ', customer.first_name, customer.last_name), 'phone', customer.phone,
      'created_at', placed.created_at, 'contacted_at', placed.due_contacted_at, 'seller', case when placed.source = 'store' then placed.seller_name end
    ) order by placed.created_at), '[]'::jsonb)
    from public.customer_orders placed
    join public.customers customer on customer.id = placed.customer_id
    where placed.status = 'reserved' and placed.units is not null and placed.paid = 0
      and placed.created_at <= now() - interval '7 days'
      and ((select public.has_admin_role()) or placed.source = 'web' or placed.seller_id = (select auth.uid()))
  );
end;
$$;
revoke all on function public.due_orders() from public, anon;
grant execute on function public.due_orders() to authenticated;

create function public.mark_contacted(p_orders uuid[], p_kind text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin', 'seller']);
  update public.customer_orders
  set due_contacted_at = case when p_kind = 'due' then now() else due_contacted_at end,
      route_contacted_on = case when p_kind = 'route' then public.store_day() else route_contacted_on end
  where id = any (p_orders) and status = 'reserved'
    and ((select public.has_admin_role()) or source = 'web' or seller_id = (select auth.uid()));
end;
$$;
revoke all on function public.mark_contacted(uuid[], text) from public, anon;
grant execute on function public.mark_contacted(uuid[], text) to authenticated;

-- El enlace del aviso: el cliente responde sin iniciar sesión. Solo sirve el día en que se confirma su ruta.
create function public.route_invite(p_token uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'name', customer.first_name, 'number', placed.number, 'units', placed.units,
    'open', exists (
      select 1 from public.route_days planned
      join public.delivery_routes route on route.id = planned.route_id and route.is_active
      where planned.weekday = extract(dow from public.store_day())
        and planned.route_id = case when placed.delivery_address is not null then placed.delivery_route_id else customer.route_id end
    ),
    'reply', case when placed.route_reply_on = public.store_day() then placed.route_reply end,
    'items', (
      select jsonb_agg(jsonb_build_object('product_name', item.product_name, 'option_name', item.option_name, 'quantity', item.quantity)
        order by item.product_name, item.option_name)
      from public.customer_order_items item where item.order_id = placed.id
    )
  )
  from public.customer_orders placed
  join public.customers customer on customer.id = placed.customer_id
  where placed.public_token = p_token and placed.status = 'reserved' and placed.units is not null;
$$;
revoke all on function public.route_invite(uuid) from public;
grant execute on function public.route_invite(uuid) to anon, authenticated;

-- Responder no finaliza el pedido: la vendedora lo valida con el cliente.
create function public.answer_route_invite(p_token uuid, p_reply text, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not coalesce((public.route_invite(p_token) ->> 'open')::boolean, false) then
    raise exception 'WRONG_STATUS' using errcode = '22023';
  end if;
  if p_reply is null or p_reply not in ('yes', 'no', 'more') then
    raise exception 'INVALID_REPLY' using errcode = '22023';
  end if;
  update public.customer_orders
  set route_reply = p_reply, route_reply_on = public.store_day(),
      route_reply_note = case when p_reply = 'more' then nullif(trim(p_note), '') end
  where public_token = p_token;
end;
$$;
revoke all on function public.answer_route_invite(uuid, text, text) from public;
grant execute on function public.answer_route_invite(uuid, text, text) to anon, authenticated;

-- Avisos automáticos a los clientes con un apartado en una ruta de hoy: uno al día por cada vía.
-- El correo es para quien tiene cuenta web; el WhatsApp, para todo el que tenga teléfono.
alter table public.customer_orders
  add column route_notified_on date,
  add column route_whatsapp_on date;

create function public.claim_route_notices(p_channel text)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  with claimed as (
    update public.customer_orders placed set
      route_notified_on = case when p_channel = 'email' then public.store_day() else placed.route_notified_on end,
      route_whatsapp_on = case when p_channel = 'whatsapp' then public.store_day() else placed.route_whatsapp_on end,
      route_contacted_on = case when p_channel = 'whatsapp' then public.store_day() else placed.route_contacted_on end
    from public.customers customer
    where customer.id = placed.customer_id and customer.is_active
      and placed.status = 'reserved' and placed.units is not null
      and case p_channel
        when 'email' then customer.profile_id is not null and placed.route_notified_on is distinct from public.store_day()
        -- Si la vendedora ya le escribió hoy, no se repite.
        when 'whatsapp' then customer.phone is not null and placed.route_whatsapp_on is distinct from public.store_day()
          and placed.route_contacted_on is distinct from public.store_day()
        else false end
      and exists (
        select 1 from public.route_days planned
        join public.delivery_routes route on route.id = planned.route_id and route.is_active
        where planned.weekday = extract(dow from public.store_day())
          and planned.route_id = case when placed.delivery_address is not null then placed.delivery_route_id else customer.route_id end
      )
    returning placed.id, placed.number, placed.units, placed.public_token, placed.route_notified_on, customer.first_name, customer.phone, customer.profile_id,
      case when placed.delivery_address is not null then placed.delivery_municipality else customer.municipality end as place,
      public.delivery_days_of(
        case when placed.delivery_address is not null then placed.delivery_province else customer.province end,
        case when placed.delivery_address is not null then placed.delivery_municipality else customer.municipality end
      ) as delivery_days
  )
  select coalesce(jsonb_agg(to_jsonb(claimed)), '[]'::jsonb) from claimed;
$$;
revoke all on function public.claim_route_notices(text) from public, anon, authenticated;
grant execute on function public.claim_route_notices(text) to service_role;

-- Mayoristas que llevan 15 días sin movimientos: un aviso por cada vía, y otro solo si vuelven a
-- comprar y pasan otros 15 días. Quien nunca ha pedido en este sistema no cuenta: de esos clientes
-- importados no se sabe cuándo compraron.
alter table public.customers
  add column inactivity_email_at timestamptz,
  add column inactivity_whatsapp_at timestamptz;

create function public.claim_inactive_customers(p_channel text)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  with idle as (
    select customer.id
    from public.customers customer
    join lateral (
      select max(greatest(placed.created_at, placed.saved_at, placed.confirmed_at, placed.collected_at, placed.resolved_at)) as at,
        bool_or(placed.status in ('reserved', 'payment_review', 'payment_rejected', 'confirmed', 'collecting', 'preparing', 'packed', 'shipped')) as is_open
      from public.customer_orders placed where placed.customer_id = customer.id
    ) movement on true
    where customer.is_active and customer.price_type = 'wholesale'
      and movement.at <= now() - interval '15 days' and not movement.is_open
      and case p_channel
        when 'email' then customer.profile_id is not null and coalesce(customer.inactivity_email_at < movement.at, true)
        when 'whatsapp' then customer.phone is not null and coalesce(customer.inactivity_whatsapp_at < movement.at, true)
        else false end
    order by movement.at desc
    limit 100
  ),
  claimed as (
    update public.customers customer set
      inactivity_email_at = case when p_channel = 'email' then now() else customer.inactivity_email_at end,
      inactivity_whatsapp_at = case when p_channel = 'whatsapp' then now() else customer.inactivity_whatsapp_at end
    from idle where idle.id = customer.id
    returning customer.id, customer.first_name, customer.phone, customer.profile_id
  )
  select coalesce(jsonb_agg(to_jsonb(claimed)), '[]'::jsonb) from claimed;
$$;
revoke all on function public.claim_inactive_customers(text) from public, anon, authenticated;
grant execute on function public.claim_inactive_customers(text) to service_role;

commit;
