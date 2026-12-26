-- Instalación del panel: pega TODO este archivo en Supabase > SQL Editor y pulsa Run una sola vez.
-- Reúne las migraciones de inventario, empleados, rutas y clientes. Si algo falla, no se aplica nada.
begin;

-- === 20261224020000_inventory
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

-- === 20261225010000_product_cost_and_variant_photos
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

-- === 20261226010000_staff_access
-- Agrega los puestos de empleado y delivery, y permite a la administración ver
-- las cuentas y asignarles un puesto.
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check
  check (role in ('customer', 'employee', 'seller', 'delivery', 'admin'));

create or replace function public.admin_list_accounts()
returns table (id uuid, full_name text, email text, role text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  return query
    select p.id, p.full_name, u.email::text, p.role
    from public.profiles p
    join auth.users u on u.id = p.id
    where u.email_confirmed_at is not null
    order by p.role = 'customer', p.full_name;
end;
$$;

create or replace function public.admin_set_staff_role(p_account uuid, p_role text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  if p_role is null or p_role not in ('customer', 'employee', 'seller', 'delivery') then
    raise exception 'INVALID_ROLE' using errcode = '22023';
  end if;
  -- Nunca cambia a una cuenta administradora ni crea otra.
  update public.profiles
  set role = p_role
  where profiles.id = p_account
    and profiles.role <> 'admin'
    and exists (
      select 1 from auth.users u
      where u.id = p_account and u.email_confirmed_at is not null
    );
  if not found then
    raise exception 'ACCOUNT_NOT_ELIGIBLE' using errcode = '22023';
  end if;
end;
$$;

revoke all on function public.admin_list_accounts() from public, anon;
revoke all on function public.admin_set_staff_role(uuid, text) from public, anon;
grant execute on function public.admin_list_accounts() to authenticated;
grant execute on function public.admin_set_staff_role(uuid, text) to authenticated;

-- === 20261226020000_delivery_routes
-- Rutas de entrega. La asignación por provincia y sector se agregará después.
-- Dajabón no tiene ruta propia: sus clientes van en LINEA NOROESTE 2.
create table if not exists public.delivery_routes (
  id uuid primary key default gen_random_uuid(),
  name text not null check (name = trim(name) and length(name) between 2 and 80),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create unique index if not exists delivery_routes_name_key
  on public.delivery_routes (lower(name));

alter table public.delivery_routes enable row level security;
revoke all on public.delivery_routes from anon, authenticated;
grant select, insert (name), update (name, is_active) on public.delivery_routes to authenticated;

drop policy if exists "Staff reads delivery routes" on public.delivery_routes;
create policy "Staff reads delivery routes"
  on public.delivery_routes for select to authenticated
  using (exists (
    select 1 from public.profiles
    where profiles.id = (select auth.uid()) and profiles.role <> 'customer'
  ));

drop policy if exists "Admins add delivery routes" on public.delivery_routes;
create policy "Admins add delivery routes"
  on public.delivery_routes for insert to authenticated
  with check ((select public.has_admin_role()));

drop policy if exists "Admins update delivery routes" on public.delivery_routes;
create policy "Admins update delivery routes"
  on public.delivery_routes for update to authenticated
  using ((select public.has_admin_role()))
  with check ((select public.has_admin_role()));

-- Solo la primera vez, para no recrear rutas que después se renombren.
insert into public.delivery_routes (name)
select route.name
from unnest(array[
  'CIBAO', 'ESTE 1', 'ESTE 2', 'LA ALTAGRACIA 1', 'LA ALTAGRACIA 2',
  'LA VEGA 1', 'LA VEGA 2', 'LINEA NOROESTE 1', 'LINEA NOROESTE 2', 'MICHES',
  'MOCA ETC', 'MONTE PLATA', 'NAGUA', 'NAGUA ETC', 'PUERTO PLATA 1',
  'PUERTO PLATA 2', 'SAMANA', 'SAN FRANCISCO ETC',
  'SAN JOSE SABANA IGLESIA JANICO', 'SANTIAGO', 'SANTO DOMINGO', 'SIN RUTA',
  'SUR 1', 'SUR 2', 'SUR 3', 'SUR 4'
]) as route(name)
where not exists (select 1 from public.delivery_routes);

-- === 20261226030000_customers
-- Clientes: código único, teléfono dominicano sin duplicados, ruta automática
-- y cancelación del código (manual por administración o tras dos pedidos
-- cancelados seguidos).

create or replace function public.dominican_phone(p_phone text)
returns text
language sql
immutable
set search_path = ''
as $$
  select substring(
    regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g')
    from '^1?((?:809|829|849)[0-9]{7})$'
  );
$$;

create or replace function public.normalize_place(p_text text)
returns text
language sql
immutable
set search_path = ''
as $$
  select translate(
    lower(trim(regexp_replace(coalesce(p_text, ''), '\s+', ' ', 'g'))),
    'áéíóúüñÁÉÍÓÚÜÑ', 'aeiouunaeiouun'
  );
$$;

create or replace function public.has_staff_role(p_roles text[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and role = any (p_roles)
  );
$$;
revoke all on function public.has_staff_role(text[]) from public, anon;
grant execute on function public.has_staff_role(text[]) to authenticated;

-- Los teléfonos ya guardados pasan a 10 dígitos para poder compararlos.
update public.profiles p
set phone = public.dominican_phone(p.phone)
where public.dominican_phone(p.phone) is not null
  and p.phone_normalized is distinct from public.dominican_phone(p.phone)
  and not exists (
    select 1 from public.profiles other
    where other.id <> p.id
      and public.dominican_phone(other.phone) = public.dominican_phone(p.phone)
  );

-- Asignación de rutas ---------------------------------------------------------
create table if not exists public.delivery_route_areas (
  id uuid primary key default gen_random_uuid(),
  province text not null,
  sector text not null default '', -- vacío: toda la provincia
  route_id uuid not null references public.delivery_routes(id)
);
create unique index if not exists delivery_route_areas_place_key
  on public.delivery_route_areas (public.normalize_place(province), public.normalize_place(sector));
alter table public.delivery_route_areas enable row level security;
revoke all on public.delivery_route_areas from anon, authenticated;

create or replace function public.resolve_delivery_route(p_province text, p_sector text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (
      select area.route_id
      from public.delivery_route_areas area
      join public.delivery_routes route on route.id = area.route_id and route.is_active
      where public.normalize_place(area.province) = public.normalize_place(p_province)
        and public.normalize_place(area.sector) in ('', public.normalize_place(p_sector))
      order by area.sector = ''
      limit 1
    ),
    (select id from public.delivery_routes where name = 'SIN RUTA')
  );
$$;
revoke all on function public.resolve_delivery_route(text, text) from public, anon, authenticated;

insert into public.delivery_route_areas (province, route_id)
select 'Dajabón', id from public.delivery_routes where name = 'LINEA NOROESTE 2'
on conflict do nothing;

-- Clientes --------------------------------------------------------------------
-- Un contador, y no una secuencia, para que un registro fallido no gaste código.
create table if not exists public.customer_code_counter (
  id boolean primary key default true check (id),
  last_number integer not null default 0
);
insert into public.customer_code_counter default values on conflict do nothing;
alter table public.customer_code_counter enable row level security;
revoke all on public.customer_code_counter from anon, authenticated;

create table if not exists public.customers (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  first_name text not null check (length(trim(first_name)) between 2 and 60),
  last_name text not null check (length(trim(last_name)) between 2 and 60),
  phone text not null unique check (phone ~ '^(809|829|849)[0-9]{7}$'),
  province text not null check (province in (
    'Azua', 'Baoruco', 'Barahona', 'Dajabón', 'Distrito Nacional', 'Duarte',
    'El Seibo', 'Elías Piña', 'Espaillat', 'Hato Mayor', 'Hermanas Mirabal',
    'Independencia', 'La Altagracia', 'La Romana', 'La Vega',
    'María Trinidad Sánchez', 'Monseñor Nouel', 'Monte Cristi', 'Monte Plata',
    'Pedernales', 'Peravia', 'Puerto Plata', 'Samaná', 'San Cristóbal',
    'San José de Ocoa', 'San Juan', 'San Pedro de Macorís', 'Sánchez Ramírez',
    'Santiago', 'Santiago Rodríguez', 'Santo Domingo', 'Valverde'
  )),
  sector text not null check (length(trim(sector)) between 2 and 80),
  address text not null check (length(trim(address)) between 5 and 250),
  route_id uuid not null references public.delivery_routes(id),
  is_active boolean not null default true,
  cancel_reason text,
  status_changed_at timestamptz not null default now(),
  status_changed_by uuid references public.profiles(id) on delete set null,
  profile_id uuid unique references public.profiles(id) on delete set null,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  search_text text not null default ''
);

create or replace function public.prepare_customer()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  number integer;
begin
  if tg_op = 'INSERT' then
    update public.customer_code_counter set last_number = last_number + 1
    returning last_number into number;
    new.code := 'WIN-' || lpad(number::text, greatest(5, length(number::text)), '0');
  else
    new.code := old.code;
  end if;
  new.first_name := trim(new.first_name);
  new.last_name := trim(new.last_name);
  new.sector := trim(new.sector);
  new.address := trim(new.address);
  new.route_id := public.resolve_delivery_route(new.province, new.sector);
  new.search_text := public.normalize_place(
    concat_ws(' ', new.code, new.first_name, new.last_name, new.phone, new.province, new.sector)
  );
  return new;
end;
$$;
drop trigger if exists prepare_customer_before_write on public.customers;
create trigger prepare_customer_before_write
  before insert or update on public.customers
  for each row execute function public.prepare_customer();

-- Al cambiar el mapa de rutas, todos los clientes se reasignan solos.
create or replace function public.reassign_customer_routes()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.customers
  set province = province
  where route_id is distinct from public.resolve_delivery_route(province, sector);
  return null;
end;
$$;
drop trigger if exists reassign_routes_after_area_change on public.delivery_route_areas;
create trigger reassign_routes_after_area_change
  after insert or update or delete on public.delivery_route_areas
  for each statement execute function public.reassign_customer_routes();
drop trigger if exists reassign_routes_after_route_change on public.delivery_routes;
create trigger reassign_routes_after_route_change
  after update of is_active on public.delivery_routes
  for each statement execute function public.reassign_customer_routes();

alter table public.customers enable row level security;
revoke all on public.customers from anon, authenticated;
grant select on public.customers to authenticated;
grant insert (first_name, last_name, phone, province, sector, address),
  update (first_name, last_name, phone, province, sector, address)
  on public.customers to authenticated;

drop policy if exists "Staff reads customers" on public.customers;
create policy "Staff reads customers" on public.customers for select to authenticated
  using ((select public.has_staff_role(array['admin', 'employee', 'seller'])));
drop policy if exists "Staff registers customers" on public.customers;
create policy "Staff registers customers" on public.customers for insert to authenticated
  with check ((select public.has_staff_role(array['admin', 'employee', 'seller'])));
drop policy if exists "Staff edits customers" on public.customers;
create policy "Staff edits customers" on public.customers for update to authenticated
  using ((select public.has_staff_role(array['admin', 'employee', 'seller'])))
  with check ((select public.has_staff_role(array['admin', 'employee', 'seller'])));

create or replace function public.admin_set_customer_status(p_customer uuid, p_active boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  update public.customers
  set is_active = p_active,
      cancel_reason = case when p_active then null else 'Cancelado por administración' end,
      status_changed_at = clock_timestamp(),
      status_changed_by = (select auth.uid())
  where id = p_customer and is_active <> p_active;
end;
$$;
revoke all on function public.admin_set_customer_status(uuid, boolean) from public, anon;
grant execute on function public.admin_set_customer_status(uuid, boolean) to authenticated;

-- Pedidos ---------------------------------------------------------------------
-- Base para el módulo de facturación: aquí se aplican las reglas del código.
create table if not exists public.customer_orders (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers(id),
  status text not null default 'pending' check (status in ('pending', 'delivered', 'cancelled')),
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists customer_orders_recent_idx
  on public.customer_orders (customer_id, resolved_at desc);
alter table public.customer_orders enable row level security;
revoke all on public.customer_orders from anon, authenticated;

create or replace function public.prepare_customer_order()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform 1 from public.customers where id = new.customer_id and is_active for update;
    if not found then
      raise exception 'CUSTOMER_CODE_CANCELLED' using errcode = '23514';
    end if;
    new.resolved_at := case when new.status = 'pending' then null else clock_timestamp() end;
  elsif new.status is distinct from old.status then
    new.resolved_at := case when new.status = 'pending' then null else clock_timestamp() end;
  end if;
  return new;
end;
$$;
drop trigger if exists prepare_customer_order_before_write on public.customer_orders;
create trigger prepare_customer_order_before_write
  before insert or update on public.customer_orders
  for each row execute function public.prepare_customer_order();

create or replace function public.cancel_code_after_cancelled_orders()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  since timestamptz;
  cancelled integer;
begin
  if new.status <> 'cancelled' then return null; end if;
  -- Si administración reactivó el código, la cuenta empieza de nuevo.
  select status_changed_at into since
  from public.customers where id = new.customer_id and is_active for update;
  if not found then return null; end if;

  select count(*) filter (where recent.status = 'cancelled') into cancelled
  from (
    select o.status from public.customer_orders o
    where o.customer_id = new.customer_id and o.resolved_at > since
    order by o.resolved_at desc
    limit 2
  ) recent;

  if cancelled = 2 then
    update public.customers
    set is_active = false,
        cancel_reason = 'Dos pedidos cancelados seguidos',
        status_changed_at = clock_timestamp(),
        status_changed_by = null
    where id = new.customer_id;
  end if;
  return null;
end;
$$;
drop trigger if exists cancel_code_after_order on public.customer_orders;
create trigger cancel_code_after_order
  after insert or update of status on public.customer_orders
  for each row execute function public.cancel_code_after_cancelled_orders();

-- Registro en la web ----------------------------------------------------------
create or replace function public.create_profile_for_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  normalized_phone text := public.dominican_phone(new.raw_user_meta_data ->> 'phone');
begin
  if new.invited_at is null and normalized_phone is null then
    raise exception 'PHONE_REQUIRED_OR_INVALID' using errcode = '23514';
  end if;

  insert into public.profiles (id, full_name, phone, phone_normalized, role)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'full_name', ''),
    normalized_phone,
    normalized_phone,
    'customer'
  );
  return new;
end;
$$;

create or replace function public.normalize_profile_phone()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.phone_normalized := public.dominican_phone(new.phone);
  if nullif(trim(new.phone), '') is not null and new.phone_normalized is null then
    raise exception 'PHONE_REQUIRED_OR_INVALID' using errcode = '23514';
  end if;
  return new;
end;
$$;

-- El cliente web recibe su código al verificar el correo. Si su teléfono ya fue
-- registrado en el panel, se enlaza con ese cliente y conserva su código.
create or replace function public.create_customer_for_verified_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  data jsonb := new.raw_user_meta_data;
  customer_phone text := public.dominican_phone(data ->> 'phone');
begin
  if new.email_confirmed_at is null or customer_phone is null or data ->> 'province' is null then
    return new;
  end if;
  if exists (select 1 from public.customers where profile_id = new.id) then
    return new;
  end if;
  update public.customers set profile_id = new.id
  where phone = customer_phone and profile_id is null;
  if not found then
    insert into public.customers (first_name, last_name, phone, province, sector, address, profile_id, created_by)
    values (
      data ->> 'first_name', data ->> 'last_name', customer_phone,
      data ->> 'province', data ->> 'sector', data ->> 'address', new.id, new.id
    );
  end if;
  return new;
exception when others then
  -- Un dato incorrecto no debe impedir que la persona verifique su cuenta.
  raise warning 'No se pudo crear el cliente de la cuenta %: %', new.id, sqlerrm;
  return new;
end;
$$;
drop trigger if exists on_auth_user_verified_customer on auth.users;
create trigger on_auth_user_verified_customer
  after insert or update of email_confirmed_at on auth.users
  for each row execute function public.create_customer_for_verified_user();

revoke all on function public.prepare_customer() from public, anon, authenticated;
revoke all on function public.reassign_customer_routes() from public, anon, authenticated;
revoke all on function public.prepare_customer_order() from public, anon, authenticated;
revoke all on function public.cancel_code_after_cancelled_orders() from public, anon, authenticated;
revoke all on function public.create_profile_for_auth_user() from public, anon, authenticated;
revoke all on function public.create_customer_for_verified_user() from public, anon, authenticated;

commit;
