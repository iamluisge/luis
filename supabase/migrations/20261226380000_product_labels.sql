-- Etiquetas de la tienda: "Pocas unidades" (10 o menos entre libres y apartadas),
-- "Se vende rápido" (10 o más vendidas en 7 días) y "En tendencia" (3 clientes o más en 7 días).
-- Se puede ejecutar más de una vez.
begin;

create or replace function public.product_marks()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with visible as (
    select id from public.inventory_products
    where is_listed or (select public.has_staff_role(array['admin', 'seller']))
  ),
  held as (
    select item.variant_id, sum(item.quantity) as units
    from public.customer_order_items item
    join public.customer_orders placed on placed.id = item.order_id
    where placed.status in ('reserved', 'payment_review', 'payment_rejected')
    group by item.variant_id
  ),
  existing as (
    select variant.product_id, sum(variant.stock + coalesce(held.units, 0)) as units
    from public.inventory_variants variant
    left join held on held.variant_id = variant.id
    group by variant.product_id
  ),
  week as (
    select variant.product_id, sum(item.quantity) as units, count(distinct placed.customer_id) as customers
    from public.customer_order_items item
    join public.customer_orders placed on placed.id = item.order_id
    join public.inventory_variants variant on variant.id = item.variant_id
    where placed.status in ('confirmed', 'collecting', 'preparing', 'packed', 'shipped', 'received', 'delivered')
      and placed.confirmed_at > now() - interval '7 days'
    group by variant.product_id
  )
  select jsonb_build_object(
    'low', (
      select coalesce(jsonb_agg(visible.id), '[]'::jsonb)
      from visible join existing on existing.product_id = visible.id
      where existing.units between 1 and 10
    ),
    'fast', (
      select coalesce(jsonb_agg(visible.id), '[]'::jsonb)
      from visible join week on week.product_id = visible.id where week.units >= 10
    ),
    'trending', (
      select coalesce(jsonb_agg(visible.id), '[]'::jsonb)
      from visible join week on week.product_id = visible.id where week.customers >= 3
    ),
    'new', (
      select coalesce(jsonb_agg(id), '[]'::jsonb) from public.inventory_products
      where is_listed and published_at > now() - interval '15 days'
    ),
    'reserved', (
      select coalesce(jsonb_agg(variant.id), '[]'::jsonb)
      from public.inventory_variants variant
      join public.inventory_products product on product.id = variant.product_id
      where variant.stock = 0
        and (product.is_listed or (select public.has_staff_role(array['admin', 'seller'])))
        and public.has_reserved_units(variant.id)
    ),
    'hot', (
      select coalesce(jsonb_agg(product.id order by best.units desc), '[]'::jsonb)
      from public.best_sellers() best
      join public.inventory_products product on product.id = best.product_id
      where product.is_listed or (select public.has_staff_role(array['admin', 'seller']))
    ),
    'offers', (
      select coalesce(jsonb_object_agg(id, jsonb_build_object('price', offer_price, 'kind', offer_kind, 'ends_at', offer_ends_at)), '{}'::jsonb)
      from public.inventory_products
      where public.current_offer(offer_price, offer_starts_at, offer_ends_at, now()) is not null
        and (is_listed or (select public.has_staff_role(array['admin', 'seller'])))
    )
  );
$$;
revoke all on function public.product_marks() from public;
grant execute on function public.product_marks() to anon, authenticated;

commit;
notify pgrst, 'reload schema';
select 'LISTO: etiquetas de la tienda' as resultado;
