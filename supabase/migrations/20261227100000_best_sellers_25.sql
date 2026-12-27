-- Lo más vendido: 25 unidades o más confirmadas en los últimos 30 días, los diez primeros.
create or replace function public.best_sellers()
returns table (product_id uuid, units bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select variant.product_id, sum(item.quantity) as units
  from public.customer_order_items item
  join public.customer_orders placed on placed.id = item.order_id
  join public.inventory_variants variant on variant.id = item.variant_id
  where placed.status in ('confirmed', 'collecting', 'preparing', 'packed', 'shipped', 'received', 'delivered')
    and placed.confirmed_at > now() - interval '30 days'
  group by variant.product_id
  having sum(item.quantity) >= 25
  order by units desc, variant.product_id
  limit 10;
$$;
