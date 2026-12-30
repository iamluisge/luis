-- Seguridad de precios: a la factura se le descuenta un 5%, y ni con ese descuento un producto puede salir al costo
-- o por menos. Tampoco se puede poner una oferta que lo deje al costo o por debajo.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

create or replace function public.keeps_profit(p_price numeric, p_cost numeric)
returns boolean language sql immutable set search_path = ''
as $$ select p_cost is null or p_price is null or round(p_price * 0.95, 2) > p_cost $$;
revoke all on function public.keeps_profit(numeric, numeric) from public, anon, authenticated;

do $$
declare
  change record;
  definition text;
  target oid;
begin
  for change in select * from (values
    ('admin_set_product_prices', 'least(p_retail, p_prices[4]) < cost_value', 'not public.keeps_profit(least(p_retail, p_prices[4]), cost_value)'),
    ('admin_update_product', 'retail_price < cost_value', 'not public.keeps_profit(retail_price, cost_value)'),
    ('admin_update_product', 'and price < cost_value', 'and not public.keeps_profit(price, cost_value)'),
    ('admin_register_purchase', 'product.retail_price < cost.cost_price', 'not public.keeps_profit(product.retail_price, cost.cost_price)'),
    ('admin_register_purchase', 'and tier.price < cost.cost_price', 'and not public.keeps_profit(tier.price, cost.cost_price)')
  ) as line (name, old, new) loop
    select proc.oid into strict target from pg_proc proc where proc.pronamespace = 'public'::regnamespace and proc.proname = change.name;
    definition := pg_get_functiondef(target);
    if position(change.new in definition) = 0 then
      if position(change.old in definition) = 0 then raise exception '% cambió: hay que revisarla', change.name; end if;
      execute replace(definition, change.old, change.new);
    end if;
  end loop;
end;
$$;

-- p_price vacío quita la oferta.
create or replace function public.admin_set_product_offer(
  p_product uuid, p_price numeric, p_kind text default 'offer', p_starts timestamptz default null, p_ends timestamptz default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  if exists (select 1 from public.inventory_product_costs where product_id = p_product and cost_price >= round(p_price, 2)) then
    raise exception 'OFFER_BELOW_COST' using errcode = '22023';
  end if;
  update public.inventory_products
  set offer_price = round(p_price, 2), offer_kind = case when p_price is null then 'offer' else p_kind end,
      offer_starts_at = case when p_price is not null then p_starts end,
      offer_ends_at = case when p_price is not null then p_ends end
  where id = p_product and (p_price is null or round(p_price, 2) < retail_price);
  if not found or p_ends <= now() then
    raise exception 'INVALID_OFFER' using errcode = '22023';
  end if;
end;
$$;

commit;
notify pgrst, 'reload schema';
select 'LISTO: seguridad de precios y ofertas' as resultado;
