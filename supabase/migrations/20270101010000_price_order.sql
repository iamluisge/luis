-- Los precios siempre bajan: cada precio al por mayor es menor que el anterior, y el de al detalle nunca es menor que el primero al por mayor.
-- Los que ya están guardados no cambian; al final salen los que hay que corregir.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

do $$
declare
  target oid;
  definition text;
  old constant text := 'p_prices[1] < p_prices[2] or p_prices[2] < p_prices[3] or p_prices[3] < p_prices[4]';
  new constant text := 'p_retail < p_prices[1] or p_prices[1] <= p_prices[2] or p_prices[2] <= p_prices[3] or p_prices[3] <= p_prices[4]';
begin
  select oid into strict target from pg_proc where pronamespace = 'public'::regnamespace and proname = 'admin_set_product_prices';
  definition := pg_get_functiondef(target);
  if position(new in definition) = 0 then
    if position(old in definition) = 0 then raise exception 'admin_set_product_prices cambió: hay que revisarla'; end if;
    execute replace(definition, old, new);
  end if;
end;
$$;

commit;
notify pgrst, 'reload schema';

with prices as (
  select product.id, product.name, product.retail_price as retail,
    max(tier.price) filter (where tier.min_quantity = 1) as p1, max(tier.price) filter (where tier.min_quantity = 3) as p2,
    max(tier.price) filter (where tier.min_quantity = 6) as p3, max(tier.price) filter (where tier.min_quantity = 12) as p4
  from public.inventory_products product join public.inventory_wholesale_tiers tier on tier.product_id = product.id
  group by product.id
)
select 'LISTO' as resultado, '' as producto, null::numeric as al_detalle, null::numeric as "1_a_2", null::numeric as "3_a_5", null::numeric as "6_a_11", null::numeric as "12_o_mas"
union all
select 'REVISAR', name, retail, p1, p2, p3, p4 from prices where retail < p1 or p1 <= p2 or p2 <= p3 or p3 <= p4
order by 1, 2;
