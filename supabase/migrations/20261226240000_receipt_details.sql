-- Winkel: la prefactura muestra la vendedora, la zona y el color, diseño, talla y fotos de cada artículo.
-- El cliente revisa su apartado en ese enlace y, si lo confirma, el pedido queda finalizado.
-- Incluye todo lo de 20261226220000_reserved_receipt.sql: basta con ejecutar este. Se puede repetir sin problema.
begin;

create or replace function public.order_receipt(p_token uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'number', placed.number, 'invoice_number', placed.invoice_number, 'status', placed.status,
    'name', customer.first_name, 'customer', concat_ws(' ', customer.first_name, customer.last_name), 'code', customer.code,
    'date', coalesce(placed.collected_at, placed.confirmed_at, placed.created_at),
    'units', placed.units, 'discount', placed.discount, 'promotions', placed.promotions, 'delivery_date', placed.delivery_date, 'shipping_cost', placed.shipping_cost, 'total', placed.total,
    'paid', placed.paid + case when placed.delivery_method = 'agency' then placed.transfer_amount else 0 end,
    -- Se descuenta solo al confirmar: sin él, la cuenta de un apartado cobraría de más.
    'credit', case when placed.status = 'reserved' then greatest(0, least(public.credit_balance(placed.customer_id), placed.total - placed.paid)) else 0 end,
    'seller', case when placed.source = 'web' then 'Página web' else placed.seller_name end,
    'route', case when placed.delivery_method = 'agency' then 'ENVÍO POR AGENCIA' else (
      select route.name from public.delivery_routes route
      where route.id = case when placed.delivery_address is not null then placed.delivery_route_id else customer.route_id end
    ) end,
    -- Si ya mandó dónde recibe. Por agencia no hace falta.
    'located', case when placed.delivery_method = 'agency' then null else case when placed.delivery_address is not null then placed.located_at else customer.located_at end is not null end,
    'items', (
      select jsonb_agg(jsonb_build_object(
        'product_name', item.product_name, 'option_name', item.option_name,
        'color', nullif(variant.color, ''), 'design', nullif(variant.design, ''), 'size', nullif(variant.size, ''),
        -- Las del color (o diseño) y, si no tiene propias, las del producto.
        'photos', (
          select coalesce(jsonb_agg(photo.storage_path order by photo.sort_order), '[]'::jsonb)
          from (
            select image.storage_path, image.sort_order, image.color = own.color as is_own, bool_or(image.color = own.color) over () as has_own
            from public.inventory_variant_images image
            cross join (select coalesce(nullif(variant.color, ''), variant.design) as color) own
            where image.product_id = variant.product_id
          ) photo
          where photo.is_own or not photo.has_own
        ),
        'quantity', item.quantity, 'unit_price', item.unit_price
      ) order by item.product_name, item.option_name)
      from public.customer_order_items item
      left join public.inventory_variants variant on variant.id = item.variant_id
      where item.order_id = placed.id
    ),
    'changes', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'notice_id', change.notice_id, 'product_name', change.product_name, 'option_name', change.option_name,
        'quantity', change.quantity, 'reason', change.reason
      ) order by change.created_at, change.product_name), '[]'::jsonb)
      from public.order_changes change where change.order_id = placed.id
    )
  )
  from public.customer_orders placed
  join public.customers customer on customer.id = placed.customer_id
  where placed.public_token = p_token
    and placed.units is not null
    and placed.status in ('reserved', 'confirmed', 'collecting', 'preparing', 'packed', 'shipped', 'received', 'delivered');
$$;
revoke all on function public.order_receipt(uuid) from public;
grant execute on function public.order_receipt(uuid) to anon, authenticated, service_role;

-- El cliente finaliza su apartado desde el enlace, sin iniciar sesión: queda confirmado, por delivery
-- y para pagar al recibir, igual que si lo finalizara la vendedora. Repetirlo no hace nada.
-- "p_total" es el total que vio. Responde en vez de fallar para que el precio al día quede guardado:
-- 'confirmed', 'changed' (tiene que revisarlo otra vez), 'closed' o 'blocked' (le faltan datos o su código está cancelado).
create or replace function public.confirm_receipt(p_token uuid, p_total numeric)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  placed public.customer_orders;
  buyer public.customers;
  order_total numeric;
begin
  select * into placed from public.customer_orders where public_token = p_token for update;
  if placed.id is null or placed.units is null then
    return 'closed';
  end if;
  if placed.status in ('confirmed', 'collecting', 'preparing', 'packed', 'shipped', 'received', 'delivered') then
    return 'confirmed';
  end if;
  if placed.status <> 'reserved' or (placed.paid = 0 and placed.created_at <= now() - interval '9 days') then
    return 'closed';
  end if;
  select * into buyer from public.customers where id = placed.customer_id;
  if not buyer.is_active or buyer.needs_data then
    return 'blocked';
  end if;
  perform public.price_order(placed.id);
  select total into order_total from public.customer_orders where id = placed.id;
  if order_total is distinct from round(p_total, 2) then
    return 'changed';
  end if;
  perform public.apply_credit(placed.id);
  update public.customer_orders
  set status = 'confirmed', confirmed_at = now(), delivery_method = 'delivery', payment_method = 'cash', transfer_amount = 0
  where id = placed.id;
  return 'confirmed';
end;
$$;
revoke all on function public.confirm_receipt(uuid, numeric) from public;
grant execute on function public.confirm_receipt(uuid, numeric) to anon, authenticated;

commit;
select 'LISTO: el cliente ya puede confirmar su pedido desde la prefactura' as resultado;
