-- Mercancía que lleva 30 días o más en la tienda sin que se venda ninguna unidad.
begin;

create or replace function public.idle_products()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin']);
  return (
    with stocked as (
      select product_id, sum(stock) as stock from public.inventory_variants group by product_id having sum(stock) > 0
    ), sold as (
      select variant.product_id, max(coalesce(placed.confirmed_at, placed.created_at)) as last_at
      from public.customer_order_items item
      join public.customer_orders placed on placed.id = item.order_id
      join public.inventory_variants variant on variant.id = item.variant_id
      where placed.status not in ('voided', 'cancelled', 'expired')
      group by variant.product_id
    ), bought as (
      select variant.product_id, max(purchase.created_at) as last_at
      from public.purchase_items item
      join public.purchases purchase on purchase.id = item.purchase_id
      join public.inventory_variants variant on variant.id = item.variant_id
      where purchase.cancelled_at is null
      group by variant.product_id
    ), idle as (
      -- Cuenta desde la última venta o desde que llegó, lo que haya sido después.
      select product.id, product.name, stocked.stock, sold.last_at as sold_at, cost.cost_price,
        floor(extract(epoch from now() - greatest(sold.last_at, coalesce(bought.last_at, product.created_at))) / 86400)::integer as days
      from stocked
      join public.inventory_products product on product.id = stocked.product_id
      left join sold on sold.product_id = product.id
      left join bought on bought.product_id = product.id
      left join public.inventory_product_costs cost on cost.product_id = product.id
    )
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', id, 'name', name, 'stock', stock, 'days', days, 'sold_at', sold_at, 'tied', stock * cost_price
    ) order by days desc, name), '[]'::jsonb)
    from idle where days >= 30
  );
end;
$$;
revoke all on function public.idle_products() from public, anon;
grant execute on function public.idle_products() to authenticated;

commit;
notify pgrst, 'reload schema';
select 'LISTO: productos sin venderse' as resultado;
