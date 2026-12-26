-- Suplidores: solo los ve y los cambia la administración. Todo producto nuevo
-- debe tener uno. Los productos del sistema anterior entran solo con su nombre,
-- quedan "por completar" y no se pueden publicar hasta terminarlos.
begin;

create table public.suppliers (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 2 and 80),
  phone text check (phone ~ '^[0-9]{7,15}$'),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index suppliers_name_key on public.suppliers (public.normalize_place(name));
alter table public.suppliers enable row level security;
revoke all on public.suppliers from anon, authenticated;
grant select on public.suppliers to authenticated;
grant insert (name, phone), update (name, phone, is_active) on public.suppliers to authenticated;
create policy "Admins read suppliers" on public.suppliers for select to authenticated
  using ((select public.has_admin_role()));
create policy "Admins add suppliers" on public.suppliers for insert to authenticated
  with check ((select public.has_admin_role()));
create policy "Admins edit suppliers" on public.suppliers for update to authenticated
  using ((select public.has_admin_role())) with check ((select public.has_admin_role()));

-- Junto al costo, que el público no puede leer.
alter table public.inventory_product_costs
  add column supplier_id uuid references public.suppliers(id);
create index inventory_product_costs_supplier_idx on public.inventory_product_costs (supplier_id);

alter table public.inventory_products
  alter column category drop not null,
  alter column retail_price drop not null,
  add column needs_data boolean not null default false,
  add constraint inventory_products_complete check (
    (needs_data or category is not null)
    and (not is_listed or (not needs_data and retail_price is not null))
  );

drop function public.admin_create_inventory_product(jsonb, jsonb, jsonb, jsonb);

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
  values (new_product_id, cost_value, supplier);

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
revoke all on function public.admin_create_inventory_product(jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.admin_create_inventory_product(jsonb, jsonb, jsonb) to authenticated;

-- Lista de precios: uno al detalle y cuatro al por mayor (desde 1, 3, 6 y 12).
create function public.admin_set_product_prices(p_product uuid, p_retail numeric, p_prices numeric[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  cost_value numeric;
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  select cost_price into cost_value from public.inventory_product_costs where product_id = p_product;
  if p_retail is null or p_retail <= 0
    or array_length(p_prices, 1) is distinct from 4
    or array_position(p_prices, null) is not null
    or p_prices[4] <= 0
    or p_prices[1] < p_prices[2] or p_prices[2] < p_prices[3] or p_prices[3] < p_prices[4]
  then
    raise exception 'INVALID_PRICES' using errcode = '22023';
  end if;
  if least(p_retail, p_prices[4]) < cost_value then
    raise exception 'PRICE_BELOW_COST' using errcode = '22023';
  end if;

  update public.inventory_products set retail_price = p_retail where id = p_product;
  if not found then
    raise exception 'UNKNOWN_PRODUCT' using errcode = '22023';
  end if;
  insert into public.inventory_wholesale_tiers (product_id, min_quantity, price)
  values
    (p_product, 1, p_prices[1]), (p_product, 3, p_prices[2]),
    (p_product, 6, p_prices[3]), (p_product, 12, p_prices[4])
  on conflict (product_id, min_quantity) do update set price = excluded.price;
end;
$$;
revoke all on function public.admin_set_product_prices(uuid, numeric, numeric[]) from public, anon;
grant execute on function public.admin_set_product_prices(uuid, numeric, numeric[]) to authenticated;

-- Solo sale en la web un producto completo, con precio y con fotos.
create function public.admin_set_product_listed(p_product uuid, p_listed boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  update public.inventory_products product
  set is_listed = p_listed
  where product.id = p_product and (
    not p_listed or (
      not product.needs_data and product.retail_price is not null
      and exists (select 1 from public.inventory_variant_images where product_id = p_product)
    )
  );
  if not found then
    raise exception 'PRODUCT_NOT_READY' using errcode = '22023';
  end if;
end;
$$;
revoke all on function public.admin_set_product_listed(uuid, boolean) from public, anon;
grant execute on function public.admin_set_product_listed(uuid, boolean) to authenticated;

commit;
