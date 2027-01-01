-- Un precio muy alto para su costo, o un costo muy bajo en una compra, ya no se rechaza: la pantalla avisa y pregunta
-- si de verdad se guarda así, y decide quien administra. Vender al costo o por menos se sigue rechazando.
-- Va después de 20270101030000_price_too_high.sql. Pega TODO este archivo en Supabase > SQL Editor y pulsa Run. Se puede repetir sin problema.
begin;

do $$
declare
  change record;
  definition text;
  target oid;
begin
  for change in select * from (values
    ('admin_set_product_prices',
      'if public.price_too_high(p_retail, p_prices[1], cost_value) then raise exception ''PRICE_TOO_HIGH'' using errcode = ''22023''; end if;'),
    ('admin_update_product',
      'if p_changes ? ''costPrice'' and exists (select 1 from public.inventory_products product left join public.inventory_wholesale_tiers tier on tier.product_id = product.id and tier.min_quantity = 1 where product.id = p_product and public.price_too_high(product.retail_price, tier.price, cost_value)) then raise exception ''PRICE_TOO_HIGH'' using errcode = ''22023''; end if;'),
    ('admin_create_inventory_product',
      'if exists (select 1 from public.inventory_products product left join public.inventory_wholesale_tiers tier on tier.product_id = product.id and tier.min_quantity = 1 where product.id = new_product_id and public.price_too_high(product.retail_price, tier.price, cost_value)) then raise exception ''PRICE_TOO_HIGH'' using errcode = ''22023''; end if;'),
    ('admin_register_purchase',
      'if exists (select 1 from jsonb_array_elements(p_items) as item join public.inventory_variants variant on variant.id = (item ->> ''variantId'')::uuid join public.inventory_products product on product.id = variant.product_id where public.cost_too_low(product.retail_price, (item ->> ''unitCost'')::numeric)) then raise exception ''COST_TOO_LOW'' using errcode = ''22023''; end if;')
  ) as line (name, guard) loop
    select proc.oid into strict target from pg_proc proc where proc.pronamespace = 'public'::regnamespace and proc.proname = change.name;
    definition := replace(pg_get_functiondef(target), change.guard || chr(10) || '  ', '');
    if definition ~ 'price_too_high|cost_too_low' then raise exception '% cambió: hay que revisarla', change.name; end if;
    execute definition;
  end loop;
end;
$$;

commit;
notify pgrst, 'reload schema';
select 'LISTO: los precios altos se avisan y tú decides' as resultado;
