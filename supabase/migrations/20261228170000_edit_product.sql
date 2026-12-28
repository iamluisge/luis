-- Eliminar un producto que nunca tuvo movimiento, y corregir un producto ya registrado: nombre, descripción, categoría, género, costo, suplidor, precios y los nombres de sus colores, diseños y tallas.
begin;

-- Solo llega lo que cambió. Las ventas ya hechas conservan el costo que tenían.
create or replace function public.admin_update_product(p_product uuid, p_changes jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  cost_value numeric;
  supplier uuid;
  prices numeric[];
  renames jsonb := coalesce(p_changes -> 'renames', '[]'::jsonb);
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  perform 1 from public.inventory_products where id = p_product and not needs_data for update;
  if not found then
    raise exception 'PRODUCT_NOT_FOUND' using errcode = '22023';
  end if;

  if p_changes ?| array['name', 'description', 'category', 'gender'] then
    if p_changes ? 'name' and length(trim(coalesce(p_changes ->> 'name', ''))) not between 2 and 160
      or p_changes ? 'category' and length(trim(coalesce(p_changes ->> 'category', ''))) not between 2 and 60
      or p_changes ? 'gender' and coalesce(p_changes ->> 'gender', '') not in ('women', 'men', 'unisex', 'none')
    then
      raise exception 'INVALID_PRODUCT' using errcode = '22023';
    end if;
    update public.inventory_products set
      name = case when p_changes ? 'name' then trim(p_changes ->> 'name') else name end,
      description = case when p_changes ? 'description' then trim(coalesce(p_changes ->> 'description', '')) else description end,
      category = case when p_changes ? 'category' then trim(p_changes ->> 'category') else category end,
      gender = case when p_changes ? 'gender' then p_changes ->> 'gender' else gender end
    where id = p_product;
  end if;

  if p_changes ?| array['costPrice', 'supplierId'] then
    select cost.cost_price, cost.supplier_id into cost_value, supplier from public.inventory_product_costs cost where cost.product_id = p_product;
    if p_changes ? 'costPrice' then
      cost_value := (p_changes ->> 'costPrice')::numeric;
    end if;
    if cost_value is null or cost_value <= 0 then
      raise exception 'INVALID_COST' using errcode = '22023';
    end if;
    if p_changes ? 'supplierId' then
      select id into supplier from public.suppliers where id = (p_changes ->> 'supplierId')::uuid and is_active;
      if not found then
        raise exception 'SUPPLIER_REQUIRED' using errcode = '22023';
      end if;
    end if;
    insert into public.inventory_product_costs (product_id, cost_price, supplier_id) values (p_product, cost_value, supplier)
    on conflict (product_id) do update set cost_price = excluded.cost_price, supplier_id = excluded.supplier_id, updated_at = now();
  end if;

  if p_changes ? 'retail' then
    select array_agg(value::numeric order by position) into prices from jsonb_array_elements_text(p_changes -> 'prices') with ordinality as item(value, position);
    perform public.admin_set_product_prices(p_product, (p_changes ->> 'retail')::numeric, prices);
  elsif p_changes ? 'costPrice' and (
    exists (select 1 from public.inventory_products where id = p_product and retail_price < cost_value)
    or exists (select 1 from public.inventory_wholesale_tiers where product_id = p_product and price < cost_value)
  ) then
    raise exception 'PRICE_BELOW_COST' using errcode = '22023';
  end if;

  if jsonb_array_length(renames) > 0 then
    if exists (
      select 1 from jsonb_array_elements(renames) as item
      where item ->> 'kind' not in ('color', 'design', 'size') or coalesce(item ->> 'from', '') = '' or length(trim(coalesce(item ->> 'to', ''))) not between 1 and 60
    ) then
      raise exception 'INVALID_NAME' using errcode = '22023';
    end if;
    -- Primero un nombre de paso, para poder intercambiar dos: el rojo por el azul y el azul por el rojo.
    update public.inventory_variant_images image set color = chr(1) || trim(item ->> 'to')
    from jsonb_array_elements(renames) as item
    where image.product_id = p_product and item ->> 'kind' in ('color', 'design') and image.color = item ->> 'from';
    update public.inventory_variants variant set color = chr(1) || trim(item ->> 'to')
    from jsonb_array_elements(renames) as item where variant.product_id = p_product and item ->> 'kind' = 'color' and variant.color = item ->> 'from';
    update public.inventory_variants variant set design = chr(1) || trim(item ->> 'to')
    from jsonb_array_elements(renames) as item where variant.product_id = p_product and item ->> 'kind' = 'design' and variant.design = item ->> 'from';
    update public.inventory_variants variant set size = chr(1) || trim(item ->> 'to')
    from jsonb_array_elements(renames) as item where variant.product_id = p_product and item ->> 'kind' = 'size' and variant.size = item ->> 'from';
    update public.inventory_variant_images set color = substr(color, 2) where product_id = p_product and color like chr(1) || '%';
    update public.inventory_variants set color = ltrim(color, chr(1)), design = ltrim(design, chr(1)), size = ltrim(size, chr(1))
    where product_id = p_product and (color like chr(1) || '%' or design like chr(1) || '%' or size like chr(1) || '%');
  end if;
end;
$$;
revoke all on function public.admin_update_product(uuid, jsonb) from public, anon;
grant execute on function public.admin_update_product(uuid, jsonb) to authenticated;

-- Solo se elimina lo que nunca tuvo existencias, compras ni pedidos: lo demás hace falta para las facturas y los reportes.
-- Devuelve dónde están sus fotos, para borrarlas también.
create or replace function public.admin_delete_product(p_product uuid)
returns text[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  photos text[];
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  perform 1 from public.inventory_products where id = p_product for update;
  if not found then
    raise exception 'PRODUCT_NOT_FOUND' using errcode = '22023';
  end if;
  perform 1 from public.inventory_variants where product_id = p_product for update;
  if exists (
    select 1 from public.inventory_variants variant where variant.product_id = p_product and (
      variant.stock > 0
      or exists (select 1 from public.purchase_items where variant_id = variant.id)
      or exists (select 1 from public.customer_order_items where variant_id = variant.id)
      or exists (select 1 from public.order_changes where variant_id = variant.id)
      or exists (select 1 from public.order_return_items where variant_id = variant.id)
      or exists (select 1 from public.order_item_costs where variant_id = variant.id)
    )
  ) then
    raise exception 'PRODUCT_HAS_HISTORY' using errcode = '22023';
  end if;
  if exists (select 1 from public.promotions where gift_product_id = p_product) or exists (select 1 from public.promotion_products where product_id = p_product) then
    raise exception 'PRODUCT_IN_PROMOTION' using errcode = '22023';
  end if;
  select coalesce(array_agg(storage_path), '{}') into photos from public.inventory_variant_images where product_id = p_product;
  delete from public.inventory_products where id = p_product;
  return photos;
end;
$$;
revoke all on function public.admin_delete_product(uuid) from public, anon;
grant execute on function public.admin_delete_product(uuid) to authenticated;

commit;
notify pgrst, 'reload schema';
select 'LISTO: ya se pueden editar y eliminar productos' as resultado;
