-- Winkel: la vendedora le envía al cliente la cuenta de su apartado (Facturación > Enviar cuenta).
-- El enlace de la prefactura abre también los apartados. Va después de 20261226210000_server_grants.sql.
-- Se puede repetir sin problema.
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
    'items', (
      select jsonb_agg(jsonb_build_object(
        'product_name', item.product_name, 'option_name', item.option_name, 'quantity', item.quantity, 'unit_price', item.unit_price
      ) order by item.product_name, item.option_name)
      from public.customer_order_items item where item.order_id = placed.id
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

commit;
select 'LISTO: cuenta de apartados instalada' as resultado;
