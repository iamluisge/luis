create table if not exists public.inventory_products (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 2 and 160),
  description text not null default '',
  category text not null check (category in ('Hogar', 'Tecnología', 'Moda', 'Accesorios')),
  retail_price numeric(12, 2) not null check (retail_price > 0),
  is_listed boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.inventory_variants (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.inventory_products(id) on delete cascade,
  color text not null default '',
  size text not null default '',
  stock integer not null default 0 check (stock >= 0),
  unique (product_id, color, size)
);

create table if not exists public.inventory_wholesale_tiers (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.inventory_products(id) on delete cascade,
  min_quantity integer not null check (min_quantity in (1, 3, 6, 12)),
  price numeric(12, 2) not null check (price > 0),
  unique (product_id, min_quantity)
);

alter table public.inventory_products enable row level security;
alter table public.inventory_variants enable row level security;
alter table public.inventory_wholesale_tiers enable row level security;

revoke all on public.inventory_products, public.inventory_variants, public.inventory_wholesale_tiers from anon, authenticated;
grant select on public.inventory_products, public.inventory_variants, public.inventory_wholesale_tiers to anon, authenticated;
grant execute on function public.has_admin_role() to anon, authenticated;

drop policy if exists "Anyone reads published inventory products" on public.inventory_products;
create policy "Anyone reads published inventory products"
  on public.inventory_products for select to anon, authenticated
  using (is_listed or (select public.has_admin_role()));

drop policy if exists "Admins read inventory variants" on public.inventory_variants;
create policy "Admins read inventory variants"
  on public.inventory_variants for select to authenticated
  using (
    (select public.has_admin_role()) or exists (
      select 1 from public.inventory_products
      where id = product_id and is_listed
    )
  );

drop policy if exists "Admins read wholesale prices" on public.inventory_wholesale_tiers;
create policy "Admins read wholesale prices"
  on public.inventory_wholesale_tiers for select to authenticated
  using ((select public.has_admin_role()));

drop policy if exists "Anyone reads public product variants" on public.inventory_variants;
create policy "Anyone reads public product variants"
  on public.inventory_variants for select to anon
  using (exists (
    select 1 from public.inventory_products
    where id = product_id and is_listed
  ));

create or replace function public.admin_create_inventory_product(
  p_product jsonb,
  p_variants jsonb,
  p_tiers jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_product_id uuid;
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;

  insert into public.inventory_products (name, description, category, retail_price, is_listed)
  values (
    p_product ->> 'name',
    coalesce(p_product ->> 'description', ''),
    p_product ->> 'category',
    (p_product ->> 'retailPrice')::numeric,
    coalesce((p_product ->> 'isListed')::boolean, false)
  )
  returning id into new_product_id;

  insert into public.inventory_variants (product_id, color, size, stock)
  select
    new_product_id,
    coalesce(variant ->> 'color', ''),
    coalesce(variant ->> 'size', ''),
    (variant ->> 'stock')::integer
  from jsonb_array_elements(p_variants) as variant;

  insert into public.inventory_wholesale_tiers (product_id, min_quantity, price)
  select
    new_product_id,
    (tier ->> 'minQuantity')::integer,
    (tier ->> 'price')::numeric
  from jsonb_array_elements(p_tiers) as tier;

  return new_product_id;
end;
$$;

revoke all on function public.admin_create_inventory_product(jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.admin_create_inventory_product(jsonb, jsonb, jsonb) to authenticated;
