-- Un producto no se guarda si el precio es demasiado alto para su costo: lo más es 90% por encima al detalle y 50% en el primero al por mayor.
-- En las compras el costo puede bajar de verdad: solo se rechaza si el precio pasa de 3 veces el costo escrito.
-- Los que ya están guardados no cambian; al final salen los que hay que revisar.
-- Va después de 20261230090000_price_safety.sql. Pega TODO este archivo en Supabase > SQL Editor y pulsa Run. Se puede repetir sin problema.
begin;

-- El tope se redondea hacia arriba de 5 en 5 pesos, para poder redondear los precios de lo barato.
create or replace function public.price_too_high(p_retail numeric, p_wholesale numeric, p_cost numeric)
returns boolean language sql immutable set search_path = ''
as $$ select coalesce(p_retail > ceil(p_cost * 1.9 / 5) * 5, false) or coalesce(p_wholesale > ceil(p_cost * 1.5 / 5) * 5, false) $$;
create or replace function public.cost_too_low(p_price numeric, p_cost numeric)
returns boolean language sql immutable set search_path = ''
as $$ select coalesce(p_price > p_cost * 3, false) $$;
revoke all on function public.price_too_high(numeric, numeric, numeric), public.cost_too_low(numeric, numeric) from public, anon, authenticated;

do $$
declare
  change record;
  definition text;
  target oid;
begin
  -- La revisión se pone justo antes de la línea "spot" de cada función. "old": la de la primera versión de este archivo.
  for change in select * from (values
    ('admin_set_product_prices', 'update public.inventory_products set retail_price = p_retail where id = p_product;',
      'if public.cost_too_low(p_retail, cost_value) then raise exception ''COST_TOO_LOW'' using errcode = ''22023''; end if;',
      'if public.price_too_high(p_retail, p_prices[1], cost_value) then raise exception ''PRICE_TOO_HIGH'' using errcode = ''22023''; end if;'),
    ('admin_update_product', 'if jsonb_array_length(renames) > 0 then',
      'if p_changes ? ''costPrice'' and exists (select 1 from public.inventory_products where id = p_product and public.cost_too_low(retail_price, cost_value)) then raise exception ''COST_TOO_LOW'' using errcode = ''22023''; end if;',
      'if p_changes ? ''costPrice'' and exists (select 1 from public.inventory_products product left join public.inventory_wholesale_tiers tier on tier.product_id = product.id and tier.min_quantity = 1 where product.id = p_product and public.price_too_high(product.retail_price, tier.price, cost_value)) then raise exception ''PRICE_TOO_HIGH'' using errcode = ''22023''; end if;'),
    ('admin_create_inventory_product', 'insert into public.inventory_product_costs (product_id, cost_price, supplier_id)',
      'if exists (select 1 from public.inventory_products where id = new_product_id and public.cost_too_low(retail_price, cost_value)) then raise exception ''COST_TOO_LOW'' using errcode = ''22023''; end if;',
      'if exists (select 1 from public.inventory_products product left join public.inventory_wholesale_tiers tier on tier.product_id = product.id and tier.min_quantity = 1 where product.id = new_product_id and public.price_too_high(product.retail_price, tier.price, cost_value)) then raise exception ''PRICE_TOO_HIGH'' using errcode = ''22023''; end if;'),
    ('admin_register_purchase', 'insert into public.purchases (supplier_id',
      'if exists (select 1 from jsonb_array_elements(p_items) as item join public.inventory_variants variant on variant.id = (item ->> ''variantId'')::uuid join public.inventory_products product on product.id = variant.product_id where public.cost_too_low(product.retail_price, (item ->> ''unitCost'')::numeric)) then raise exception ''COST_TOO_LOW'' using errcode = ''22023''; end if;',
      'if exists (select 1 from jsonb_array_elements(p_items) as item join public.inventory_variants variant on variant.id = (item ->> ''variantId'')::uuid join public.inventory_products product on product.id = variant.product_id where public.cost_too_low(product.retail_price, (item ->> ''unitCost'')::numeric)) then raise exception ''COST_TOO_LOW'' using errcode = ''22023''; end if;')
  ) as line (name, spot, old, guard) loop
    select proc.oid into strict target from pg_proc proc where proc.pronamespace = 'public'::regnamespace and proc.proname = change.name;
    definition := pg_get_functiondef(target);
    definition := replace(replace(definition, change.old || chr(10) || '  ', ''), change.guard || chr(10) || '  ', '');
    if (length(definition) - length(replace(definition, change.spot, ''))) <> length(change.spot) then raise exception '% cambió: hay que revisarla', change.name; end if;
    execute replace(definition, change.spot, change.guard || chr(10) || '  ' || change.spot);
  end loop;
end;
$$;

commit;
notify pgrst, 'reload schema';

select 'LISTO' as resultado, '' as producto, null::numeric as costo, null::numeric as al_detalle, null::numeric as por_mayor_1_a_2
union all
select 'REVISAR', product.name, cost.cost_price, product.retail_price, tier.price
from public.inventory_products product join public.inventory_product_costs cost on cost.product_id = product.id
left join public.inventory_wholesale_tiers tier on tier.product_id = product.id and tier.min_quantity = 1
where public.price_too_high(product.retail_price, tier.price, cost.cost_price)
order by 1, 2;
