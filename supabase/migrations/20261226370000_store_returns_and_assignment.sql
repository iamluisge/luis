-- Pedidos no entregados que vuelven a la tienda, y asignación de pedidos empacados por ruta.
-- Va después de 20261226360000_master_code.sql. Se puede repetir sin problema.
begin;

-- La captura es opcional: basta con una captura o una explicación.
alter table public.delivery_attempts alter column photo_path drop not null;
-- Cuándo confirmó la tienda que el pedido volvió, y quién.
alter table public.delivery_attempts add column if not exists returned_at timestamptz;
alter table public.delivery_attempts add column if not exists returned_by_name text;

create or replace function public.report_undelivered(p_order uuid, p_reason text, p_detail text, p_photo text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['delivery']);
  perform 1 from public.customer_orders
  where id = p_order and assigned_to = (select auth.uid()) and status = 'packed' for update;
  if not found or exists (select 1 from public.delivery_attempts where order_id = p_order and reviewed_at is null) then
    raise exception 'WRONG_STATUS' using errcode = '22023';
  end if;
  if p_photo is not null then
    perform public.check_proof(p_photo);
  end if;
  if nullif(trim(p_detail), '') is null and (p_photo is null or p_reason = 'other') then
    raise exception 'DETAIL_REQUIRED' using errcode = '22023';
  end if;
  insert into public.delivery_attempts (order_id, driver_id, driver_name, reason, detail, photo_path)
  values (
    p_order, (select auth.uid()), (select full_name from public.profiles where id = (select auth.uid())),
    p_reason, nullif(trim(p_detail), ''), p_photo
  );
  update public.customer_orders set route_position = null where id = p_order;
end;
$$;
revoke all on function public.report_undelivered(uuid, text, text, text) from public, anon;
grant execute on function public.report_undelivered(uuid, text, text, text) to authenticated;

-- La tienda confirma que el delivery devolvió esos pedidos: dejan de ser suyos y esperan una decisión.
create or replace function public.admin_receive_undelivered(p_driver uuid, p_orders uuid[])
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  receiver text := (select full_name from public.profiles where id = (select auth.uid()));
  found_orders integer;
begin
  perform public.require_order_staff(array['admin']);
  perform 1 from public.customer_orders where id = any (p_orders) order by id for update;
  select count(*) into found_orders from public.customer_orders placed
  where placed.id = any (p_orders) and placed.assigned_to = p_driver and placed.status = 'packed'
    and (placed.dispatched_at is not null or exists (
      select 1 from public.delivery_attempts failed where failed.order_id = placed.id and failed.reviewed_at is null
    ));
  if found_orders = 0 or found_orders is distinct from cardinality(p_orders) then
    raise exception 'WRONG_STATUS' using errcode = '22023';
  end if;
  update public.delivery_attempts set returned_at = now(), returned_by_name = receiver
  where order_id = any (p_orders) and reviewed_at is null;
  -- Lo devolvió sin reportar por qué.
  insert into public.delivery_attempts (order_id, driver_id, driver_name, reason, detail, returned_at, returned_by_name)
  select placed.id, placed.assigned_to, placed.assigned_name, 'other', 'Lo devolvió sin explicar por qué', now(), receiver
  from public.customer_orders placed
  where placed.id = any (p_orders)
    and not exists (select 1 from public.delivery_attempts failed where failed.order_id = placed.id and failed.reviewed_at is null);
  update public.customer_orders set assigned_to = null, assigned_name = null, route_position = null where id = any (p_orders);
  return found_orders;
end;
$$;
revoke all on function public.admin_receive_undelivered(uuid, uuid[]) from public, anon;
grant execute on function public.admin_receive_undelivered(uuid, uuid[]) to authenticated;

-- Dárselo a un delivery también es una decisión: sale otra vez.
create or replace function public.close_returned_attempt()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.delivery_attempts set reviewed_at = now()
  where order_id = new.id and reviewed_at is null and returned_at is not null;
  return null;
end;
$$;
revoke all on function public.close_returned_attempt() from public, anon, authenticated;
drop trigger if exists close_returned_attempt_after_assign on public.customer_orders;
create trigger close_returned_attempt_after_assign
  after update of assigned_to on public.customer_orders
  for each row when (new.assigned_to is not null and new.assigned_to is distinct from old.assigned_to)
  execute function public.close_returned_attempt();

-- Los pedidos empacados que se le pueden dar a ese delivery. Los devueltos sin decidir no salen aquí.
create or replace function public.orders_to_assign(p_driver uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin']);
  return jsonb_build_object(
    'orders', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', placed.id, 'number', placed.number, 'packages', placed.packages,
        'customer', concat_ws(' ', customer.first_name, customer.last_name),
        'place', case when placed.delivery_address is not null then placed.delivery_municipality else customer.municipality end,
        'route', coalesce(route.name, 'SIN RUTA'), 'driver', placed.assigned_name
      ) order by route.name nulls last, placed.number), '[]'::jsonb)
      from public.customer_orders placed
      join public.customers customer on customer.id = placed.customer_id
      left join public.delivery_routes route on route.id = case
        when placed.delivery_address is not null then placed.delivery_route_id else customer.route_id end
      where placed.status = 'packed' and placed.delivery_method = 'delivery' and placed.dispatched_at is null
        and placed.assigned_to is distinct from p_driver
        and not exists (select 1 from public.delivery_attempts failed where failed.order_id = placed.id and failed.reviewed_at is null)
    ),
    'returned', (
      select count(*) from public.customer_orders placed
      join public.delivery_attempts failed on failed.order_id = placed.id and failed.reviewed_at is null and failed.returned_at is not null
      where placed.status = 'packed' and placed.assigned_to is null
    )
  );
end;
$$;
revoke all on function public.orders_to_assign(uuid) from public, anon;
grant execute on function public.orders_to_assign(uuid) to authenticated;

-- El delivery valida y firma ---------------------------------------------------------
-- Administración asigna; quien pasa los paquetes y firma que los recibió es el mismo delivery.
-- "terms" guarda lo que aceptó al firmar, tal como lo leyó.
alter table public.delivery_dispatches add column if not exists terms text;

create or replace function public.dispatch_report(p_driver uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  own boolean;
begin
  perform public.require_order_staff(array['admin', 'packer', 'delivery']);
  own := p_driver is not distinct from (select auth.uid());
  if not own and not (select public.has_staff_role(array['admin', 'packer'])) then
    raise exception 'NOT_ALLOWED' using errcode = '42501';
  end if;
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
        'id', recent.id, 'number', recent.number, 'driver_name', recent.driver_name, 'orders', recent.orders, 'terms', recent.terms,
        'signature', case when own or (select public.has_admin_role()) then recent.signature end,
        'created_at', recent.created_at, 'created_by_name', recent.created_by_name
      ) order by recent.number desc), '[]'::jsonb)
      from (select * from public.delivery_dispatches where driver_id = p_driver order by number desc limit 30) recent
    )
  );
end;
$$;
revoke all on function public.dispatch_report(uuid) from public, anon;
grant execute on function public.dispatch_report(uuid) to authenticated;

-- Cada lectura marca un paquete del delivery que tiene la sesión abierta.
create or replace function public.scan_package(p_driver uuid, p_barcode text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  package public.order_packages;
  placed public.customer_orders;
begin
  perform public.require_order_staff(array['delivery']);
  if p_driver is distinct from (select auth.uid()) then
    raise exception 'NOT_ALLOWED' using errcode = '42501';
  end if;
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

create or replace function public.close_dispatch(p_driver uuid, p_orders uuid[], p_signature text)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  found_orders integer;
  dispatch_number bigint;
begin
  perform public.require_order_staff(array['delivery']);
  if p_driver is distinct from (select auth.uid()) then
    raise exception 'NOT_ALLOWED' using errcode = '42501';
  end if;
  perform 1 from public.customer_orders where id = any (p_orders) order by id for update;
  select count(*) into found_orders from public.customer_orders
  where id = any (p_orders) and assigned_to = p_driver and status = 'packed' and dispatched_at is null;
  if found_orders = 0 or found_orders is distinct from cardinality(p_orders) then
    raise exception 'WRONG_STATUS' using errcode = '22023';
  end if;
  -- Firma por todos los que le asignaron, sin dejar ninguno.
  if exists (
    select 1 from public.customer_orders
    where assigned_to = p_driver and status = 'packed' and dispatched_at is null and id <> all (p_orders)
  ) or exists (select 1 from public.order_packages where order_id = any (p_orders) and scanned_at is null) then
    raise exception 'DISPATCH_INCOMPLETE' using errcode = '22023';
  end if;
  perform public.check_proof(p_signature);
  insert into public.delivery_dispatches (driver_id, driver_name, orders, signature, terms, created_by, created_by_name)
  select p_driver, (select full_name from public.profiles where id = p_driver),
    jsonb_agg(jsonb_build_object(
      'number', placed.number, 'customer', concat_ws(' ', customer.first_name, customer.last_name), 'packages', placed.packages
    ) order by placed.number),
    p_signature,
    'Recibí todos los pedidos de esta lista y yo mismo validé sus paquetes uno por uno. Desde este momento soy el responsable de ellos: la tienda no se hace responsable si pierdo un paquete que ya me fue entregado.',
    (select auth.uid()), (select full_name from public.profiles where id = (select auth.uid()))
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

-- Dice también si ya lo recibió con su firma.
create or replace function public.my_deliveries(p_driver uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  driver uuid := public.route_driver(p_driver);
begin
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', placed.id, 'number', placed.number, 'status', placed.status, 'units', placed.units,
      'total', placed.total, 'paid', placed.paid, 'packages', placed.packages, 'note', placed.note,
      'invoice_number', placed.invoice_number,
      'pending_transfer', (
        select amount from public.customer_order_payments where order_id = placed.id and status = 'submitted'
      ),
      'rejected_reason', (
        select case when last.status = 'rejected' then coalesce(last.reason, '') end
        from public.customer_order_payments last where last.order_id = placed.id
        order by last.created_at desc limit 1
      ),
      'payment_method', placed.payment_method, 'transfer_amount', placed.transfer_amount,
      'route', coalesce(route.name, 'SIN RUTA'),
      'customer', concat_ws(' ', customer.first_name, customer.last_name), 'phone', customer.phone,
      'address', case when placed.delivery_address is not null
        then concat_ws(', ', placed.delivery_address, placed.delivery_sector, placed.delivery_municipality, placed.delivery_province)
        else concat_ws(', ', customer.address, customer.sector, customer.municipality, customer.province) end,
      'token', placed.public_token, 'requested_at', placed.location_requested_at,
      'position', placed.route_position, 'dispatched', placed.dispatched_at is not null,
      'latitude', case when placed.delivery_address is not null then placed.latitude else customer.latitude end,
      'longitude', case when placed.delivery_address is not null then placed.longitude else customer.longitude end,
      'province', case when placed.delivery_address is not null then placed.delivery_province else customer.province end,
      'municipality', case when placed.delivery_address is not null then placed.delivery_municipality else customer.municipality end,
      'attempt', (
        select jsonb_build_object('reason', failed.reason, 'detail', failed.detail, 'photo_path', failed.photo_path, 'created_at', failed.created_at)
        from public.delivery_attempts failed where failed.order_id = placed.id and failed.reviewed_at is null
      ),
      'fragile', placed.fragile_sheets > 0,
      'attempts', (select count(*) from public.delivery_attempts failed where failed.order_id = placed.id),
      -- Lo que el cliente va a mandar de vuelta.
      'returns', (
        select coalesce(jsonb_agg(public.return_json(asked.id) order by asked.number), '[]'::jsonb)
        from public.order_returns asked where asked.customer_id = customer.id and asked.status = 'requested'
      ),
      'items', (
        select jsonb_agg(jsonb_build_object(
          'variant_id', item.variant_id, 'product_name', item.product_name, 'option_name', item.option_name,
          'quantity', item.quantity, 'unit_price', item.unit_price
        ) order by item.product_name, item.option_name)
        from public.customer_order_items item where item.order_id = placed.id
      )
    ) order by placed.route_position nulls last, route.name nulls last, placed.number), '[]'::jsonb)
    from public.customer_orders placed
    join public.customers customer on customer.id = placed.customer_id
    left join public.delivery_routes route on route.id = case
      when placed.delivery_address is not null then placed.delivery_route_id else customer.route_id end
    where placed.assigned_to = driver
      and placed.status in ('confirmed', 'collecting', 'preparing', 'packed')
  );
end;
$$;
revoke all on function public.my_deliveries(uuid) from public, anon;
grant execute on function public.my_deliveries(uuid) to authenticated;

-- El cuadre dice además cuáles se llevó y cuántos paquetes tiene que devolver.
create or replace function public.delivery_report(p_driver uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  driver uuid := p_driver;
begin
  perform public.require_order_staff(array['admin', 'delivery']);
  if not (select public.has_admin_role()) then
    driver := (select auth.uid());
  end if;
  return jsonb_build_object(
    'pending', public.settlement_rows(driver, null),
    -- Artículos de clientes que recogió y todavía tiene.
    'returns', (
      select coalesce(jsonb_agg(public.return_json(asked.id) order by asked.number), '[]'::jsonb)
      from public.order_returns asked where asked.collected_by = driver and asked.status = 'collected'
    ),
    'undelivered', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', placed.id, 'number', placed.number, 'customer', concat_ws(' ', customer.first_name, customer.last_name),
        'total', placed.total, 'packages', placed.packages, 'dispatched', placed.dispatched_at is not null, 'attempt', (
          select jsonb_build_object('reason', failed.reason, 'detail', failed.detail, 'photo_path', failed.photo_path, 'created_at', failed.created_at)
          from public.delivery_attempts failed where failed.order_id = placed.id order by failed.created_at desc limit 1
        )
      ) order by placed.number), '[]'::jsonb)
      from public.customer_orders placed
      join public.customers customer on customer.id = placed.customer_id
      where placed.assigned_to = driver and placed.status = 'packed'
    ),
    'settlements', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', recent.id, 'number', recent.number, 'created_at', recent.created_at, 'cash', recent.cash,
        'received', recent.received, 'note', recent.note, 'created_by_name', recent.created_by_name,
        'rows', public.settlement_rows(null, recent.id)
      ) order by recent.number desc), '[]'::jsonb)
      from (
        select * from public.delivery_settlements where driver_id = driver order by number desc limit 30
      ) recent
    )
  );
end;
$$;
revoke all on function public.delivery_report(uuid) from public, anon;
grant execute on function public.delivery_report(uuid) to authenticated;

commit;
select 'LISTO: devoluciones a la tienda y asignación por ruta' as resultado;
