-- Categorías de tienda por departamentos. La lista vive en app/data/products.ts
-- y la API la valida; aquí solo se exige un nombre razonable, para poder
-- agregar categorías sin volver a tocar la base de datos.
begin;

alter table public.inventory_products
  drop constraint inventory_products_category_check;
alter table public.inventory_products
  add constraint inventory_products_category_check
  check (length(trim(category)) between 2 and 60);

update public.inventory_products set category = 'Ropa unisex' where category = 'Moda';
update public.inventory_products set category = 'Electrónica' where category = 'Tecnología';

-- Un producto por completar puede traer ya su costo: al completarlo se actualiza.
create or replace function public.admin_create_inventory_product(
  p_product jsonb,
  p_variants jsonb,
  p_images jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_product_id uuid;
  cost_value numeric;
  supplier uuid;
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;

  if coalesce(jsonb_typeof(p_variants), '') <> 'array'
    or coalesce(jsonb_typeof(p_images), '') <> 'array'
  then
    raise exception 'INVALID_PRODUCT_OPTIONS' using errcode = '22023';
  end if;

  if jsonb_array_length(p_variants) < 1
    or jsonb_array_length(p_variants) > 250
    or jsonb_array_length(p_images) not between 1 and 50
  then
    raise exception 'INVALID_PRODUCT_OPTIONS' using errcode = '22023';
  end if;

  cost_value := (p_product ->> 'costPrice')::numeric;
  if cost_value is null or cost_value <= 0 then
    raise exception 'INVALID_PRODUCT_PRICES' using errcode = '22023';
  end if;

  select id into supplier from public.suppliers
  where id = nullif(p_product ->> 'supplierId', '')::uuid and is_active;
  if supplier is null then
    raise exception 'SUPPLIER_REQUIRED' using errcode = '22023';
  end if;

  new_product_id := (p_product ->> 'id')::uuid;
  -- El precio pudo ponerse antes que el costo.
  if exists (
    select 1 from public.inventory_products
    where id = new_product_id and retail_price < cost_value
  ) or exists (
    select 1 from public.inventory_wholesale_tiers
    where product_id = new_product_id and price < cost_value
  ) then
    raise exception 'PRICE_BELOW_COST' using errcode = '22023';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(p_images) as image
    where coalesce(image ->> 'storagePath', '') not like new_product_id::text || '/%'
  ) then
    raise exception 'INVALID_PRODUCT_IMAGE_PATH' using errcode = '22023';
  end if;

  -- Si el producto ya existe por completar, se completa; si no, se crea.
  update public.inventory_products
  set name = p_product ->> 'name',
      description = coalesce(p_product ->> 'description', ''),
      category = p_product ->> 'category',
      needs_data = false
  where id = new_product_id and needs_data;
  if not found then
    insert into public.inventory_products (id, name, description, category)
    values (
      new_product_id,
      p_product ->> 'name',
      coalesce(p_product ->> 'description', ''),
      p_product ->> 'category'
    );
  end if;

  insert into public.inventory_product_costs (product_id, cost_price, supplier_id)
  values (new_product_id, cost_value, supplier)
  on conflict (product_id) do update
  set cost_price = excluded.cost_price, supplier_id = excluded.supplier_id;

  insert into public.inventory_variants (product_id, color, design, size, stock)
  select
    new_product_id,
    coalesce(variant ->> 'color', ''),
    coalesce(variant ->> 'design', ''),
    coalesce(variant ->> 'size', ''),
    (variant ->> 'stock')::integer
  from jsonb_array_elements(p_variants) as variant;

  insert into public.inventory_variant_images (product_id, color, storage_path, sort_order)
  select
    new_product_id,
    coalesce(image ->> 'color', ''),
    image ->> 'storagePath',
    (image ->> 'sortOrder')::integer
  from jsonb_array_elements(p_images) as image;

  return new_product_id;
end;
$$;

commit;
