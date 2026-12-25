alter table public.inventory_variants
  add column if not exists design text not null default '';

alter table public.inventory_variants
  drop constraint if exists inventory_variants_product_id_color_size_key;

alter table public.inventory_variants
  add constraint inventory_variants_product_color_design_size_key
  unique (product_id, color, design, size);

create table if not exists public.inventory_product_costs (
  product_id uuid primary key references public.inventory_products(id) on delete cascade,
  cost_price numeric(12, 2) not null check (cost_price > 0),
  updated_at timestamptz not null default now()
);

create table if not exists public.inventory_variant_images (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.inventory_products(id) on delete cascade,
  color text not null default '',
  storage_path text not null unique,
  sort_order integer not null default 0 check (sort_order >= 0),
  created_at timestamptz not null default now(),
  unique (product_id, color, sort_order)
);

alter table public.inventory_product_costs enable row level security;
alter table public.inventory_variant_images enable row level security;

revoke all on public.inventory_product_costs, public.inventory_variant_images from anon, authenticated;
grant select on public.inventory_product_costs, public.inventory_variant_images to authenticated, anon;

drop policy if exists "Admins read product costs" on public.inventory_product_costs;
create policy "Admins read product costs"
  on public.inventory_product_costs for select to authenticated
  using ((select public.has_admin_role()));

drop policy if exists "Anyone reads images of listed products" on public.inventory_variant_images;
create policy "Anyone reads images of listed products"
  on public.inventory_variant_images for select to anon, authenticated
  using (
    exists (
      select 1
      from public.inventory_products
      where id = product_id and is_listed
    )
    or (select public.has_admin_role())
  );

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'product-images',
  'product-images',
  true,
  8388608,
  array['image/jpeg', 'image/png', 'image/webp', 'image/avif']
)
on conflict (id) do update
set public = true,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Anyone reads Winkel product images" on storage.objects;
create policy "Anyone reads Winkel product images"
  on storage.objects for select to anon, authenticated
  using (bucket_id = 'product-images');

drop policy if exists "Admins upload Winkel product images" on storage.objects;
create policy "Admins upload Winkel product images"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'product-images'
    and (select public.has_admin_role())
  );

drop policy if exists "Admins update Winkel product images" on storage.objects;
create policy "Admins update Winkel product images"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'product-images'
    and (select public.has_admin_role())
  )
  with check (
    bucket_id = 'product-images'
    and (select public.has_admin_role())
  );

drop policy if exists "Admins delete Winkel product images" on storage.objects;
create policy "Admins delete Winkel product images"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'product-images'
    and (select public.has_admin_role())
  );

drop function if exists public.admin_create_inventory_product(jsonb, jsonb, jsonb);

create or replace function public.admin_create_inventory_product(
  p_product jsonb,
  p_variants jsonb,
  p_tiers jsonb,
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
  retail_value numeric;
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;

  if coalesce(jsonb_typeof(p_variants), '') <> 'array'
    or coalesce(jsonb_typeof(p_tiers), '') <> 'array'
    or coalesce(jsonb_typeof(p_images), '') <> 'array'
  then
    raise exception 'INVALID_PRODUCT_OPTIONS' using errcode = '22023';
  end if;

  if jsonb_array_length(p_variants) < 1
    or jsonb_array_length(p_variants) > 250
    or jsonb_array_length(p_tiers) <> 4
    or jsonb_array_length(p_images) > 50
  then
    raise exception 'INVALID_PRODUCT_OPTIONS' using errcode = '22023';
  end if;

  cost_value := (p_product ->> 'costPrice')::numeric;
  retail_value := (p_product ->> 'retailPrice')::numeric;
  if cost_value is null
    or cost_value <= 0
    or retail_value is null
    or retail_value < cost_value
  then
    raise exception 'INVALID_PRODUCT_PRICES' using errcode = '22023';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_tiers) as tier
    where (tier ->> 'price')::numeric < cost_value
  ) then
    raise exception 'WHOLESALE_PRICE_BELOW_COST' using errcode = '22023';
  end if;

  new_product_id := (p_product ->> 'id')::uuid;
  if exists (
    select 1
    from jsonb_array_elements(p_images) as image
    where coalesce(image ->> 'storagePath', '') not like new_product_id::text || '/%'
  ) then
    raise exception 'INVALID_PRODUCT_IMAGE_PATH' using errcode = '22023';
  end if;

  insert into public.inventory_products (id, name, description, category, retail_price, is_listed)
  values (
    new_product_id,
    p_product ->> 'name',
    coalesce(p_product ->> 'description', ''),
    p_product ->> 'category',
    retail_value,
    coalesce((p_product ->> 'isListed')::boolean, false)
  );

  insert into public.inventory_product_costs (product_id, cost_price)
  values (new_product_id, cost_value);

  insert into public.inventory_variants (product_id, color, design, size, stock)
  select
    new_product_id,
    coalesce(variant ->> 'color', ''),
    coalesce(variant ->> 'design', ''),
    coalesce(variant ->> 'size', ''),
    (variant ->> 'stock')::integer
  from jsonb_array_elements(p_variants) as variant;

  insert into public.inventory_wholesale_tiers (product_id, min_quantity, price)
  select
    new_product_id,
    (tier ->> 'minQuantity')::integer,
    (tier ->> 'price')::numeric
  from jsonb_array_elements(p_tiers) as tier;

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

revoke all on function public.admin_create_inventory_product(jsonb, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.admin_create_inventory_product(jsonb, jsonb, jsonb, jsonb) to authenticated;
