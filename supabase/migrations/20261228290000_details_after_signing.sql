-- Winkel: hasta que el delivery no valida todos sus pedidos y firma, solo ve sus rutas y cuántos pedidos son.
-- Lo que ya firmó antes lo sigue viendo aunque le asignen más. Va después de 20261226370000_store_returns_and_assignment.sql. Se puede repetir sin problema.
begin;

-- El cliente no pudo recibir cuando le tocaba: se le entrega cuando el delivery vuelva a pasar.
alter table public.customer_orders add column if not exists deferred_at timestamptz;
-- Va de camino a este cliente, y a qué hora llega más o menos.
alter table public.customer_orders add column if not exists on_way_at timestamptz;
alter table public.customer_orders add column if not exists eta_at timestamptz;

create or replace function public.defer_delivery(p_order uuid, p_later boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin', 'delivery']);
  update public.customer_orders placed set deferred_at = case when p_later then now() end
  where placed.id = p_order and placed.status = 'packed' and placed.dispatched_at is not null and placed.assigned_to is not null
    and (placed.assigned_to = (select auth.uid()) or (select public.has_admin_role()))
    and not exists (select 1 from public.delivery_attempts failed where failed.order_id = placed.id and failed.reviewed_at is null);
  if not found then
    raise exception 'WRONG_STATUS' using errcode = '22023';
  end if;
  perform public.note_order(p_order, 'deferred', jsonb_build_object('later', p_later));
end;
$$;
revoke all on function public.defer_delivery(uuid, boolean) from public, anon;
grant execute on function public.defer_delivery(uuid, boolean) to authenticated;

-- Vale solo para ese viaje: si cambia de delivery o vuelve a la tienda, empieza de nuevo.
create or replace function public.forget_deferred()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.assigned_to is distinct from old.assigned_to or new.dispatched_at is distinct from old.dispatched_at then
    new.deferred_at := null;
    new.on_way_at := null;
  end if;
  if new.status is distinct from old.status or (new.deferred_at is not null and old.deferred_at is null) then
    new.on_way_at := null;
  end if;
  if new.on_way_at is null then
    new.eta_at := null;
  end if;
  return new;
end;
$$;
drop trigger if exists forget_deferred_after_trip on public.customer_orders;
create trigger forget_deferred_after_trip before update on public.customer_orders
  for each row execute function public.forget_deferred();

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
      'position', placed.route_position, 'deferred_at', placed.deferred_at, 'on_way_at', placed.on_way_at, 'eta_at', placed.eta_at, 'dispatched', placed.dispatched_at is not null,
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
      -- El delivery ve el detalle cuando ya los validó todos y firmó; administración, siempre.
      and (placed.dispatched_at is not null or (select public.has_admin_role()))
      and placed.status in ('confirmed', 'collecting', 'preparing', 'packed')
  );
end;
$$;

create or replace function public.dispatch_report(p_driver uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  own boolean;
  hidden boolean;
begin
  perform public.require_order_staff(array['admin', 'packer', 'delivery']);
  own := p_driver is not distinct from (select auth.uid());
  if not own and not (select public.has_staff_role(array['admin', 'packer'])) then
    raise exception 'NOT_ALLOWED' using errcode = '42501';
  end if;
  -- Mientras valida solo ve la ruta y cuántos son: el cliente sale después de firmar.
  hidden := not (select public.has_staff_role(array['admin', 'packer']));
  return jsonb_build_object(
    'orders', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', placed.id, 'number', placed.number, 'status', placed.status, 'units', placed.units,
        'customer', case when hidden then '' else concat_ws(' ', customer.first_name, customer.last_name) end,
        'place', case when hidden then null when placed.delivery_address is not null then placed.delivery_municipality else customer.municipality end,
        'route', coalesce(route.name, 'SIN RUTA'),
        'packages', (
          select coalesce(jsonb_agg(jsonb_build_object('position', package.position, 'barcode', case when not hidden then package.barcode end, 'scanned', package.scanned_at is not null) order by package.position), '[]'::jsonb)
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

create or replace function public.location_recipients(p_orders uuid[], p_driver uuid default null)
returns table (token uuid, name text, phone text, number bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  driver uuid := public.route_driver(p_driver);
begin
  return query
  select distinct on (customer.id, case when placed.delivery_address is not null then placed.id end)
    placed.public_token, customer.first_name::text, customer.phone::text, placed.number::bigint
  from public.customer_orders placed
  join public.customers customer on customer.id = placed.customer_id
  where placed.id = any (p_orders) and placed.assigned_to = driver and customer.phone is not null
    and (placed.dispatched_at is not null or (select public.has_admin_role()))
    and placed.delivery_method = 'delivery' and placed.status in ('confirmed', 'collecting', 'preparing', 'packed')
  order by customer.id, case when placed.delivery_address is not null then placed.id end, placed.number;
end;
$$;

commit;
notify pgrst, 'reload schema';
select 'LISTO: el delivery ve el detalle de los pedidos cuando ya los validó y firmó, y puede dejar entregas para el retorno' as resultado;
