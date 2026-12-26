-- Decisión de mostrar o no cada producto en la página web. Nada sale en la web
-- si la administración no lo pidió; si lo pidió, sale cuando está completo y con precio.
begin;

alter table public.inventory_products add column if not exists web_wanted boolean not null default false;
update public.inventory_products set web_wanted = true where is_listed;

create or replace function public.set_product_listing()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.is_listed := new.web_wanted and not new.needs_data and new.retail_price is not null;
  return new;
end;
$$;
drop trigger if exists inventory_products_listing on public.inventory_products;
create trigger inventory_products_listing
  before insert or update on public.inventory_products
  for each row execute function public.set_product_listing();

create or replace function public.admin_set_product_listed(p_product uuid, p_listed boolean)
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
  set web_wanted = coalesce(p_listed, false)
  where product.id = p_product and (
    not coalesce(p_listed, false) or (
      not product.needs_data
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

-- Compras: son las que suben las existencias. Registrar un producto lo deja en cero.
create table public.purchases (
  id uuid primary key default gen_random_uuid(),
  number bigint generated always as identity unique,
  supplier_id uuid not null references public.suppliers(id),
  invoice_number text check (length(invoice_number) between 1 and 40),
  purchased_on date not null,
  total numeric(14, 2) not null check (total > 0),
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  cancelled_at timestamptz,
  cancelled_by uuid
);
create table public.purchase_items (
  purchase_id uuid not null references public.purchases(id),
  variant_id uuid not null references public.inventory_variants(id),
  quantity integer not null check (quantity between 1 and 100000),
  unit_cost numeric(12, 2) not null check (unit_cost > 0),
  primary key (purchase_id, variant_id)
);
create index purchase_items_variant_idx on public.purchase_items (variant_id);
create index purchases_supplier_idx on public.purchases (supplier_id);
alter table public.purchases enable row level security;
alter table public.purchase_items enable row level security;
revoke all on public.purchases, public.purchase_items from anon, authenticated;
grant select on public.purchases, public.purchase_items to authenticated;
create policy "Admins read purchases" on public.purchases for select to authenticated
  using ((select public.has_admin_role()));
create policy "Admins read purchase items" on public.purchase_items for select to authenticated
  using ((select public.has_admin_role()));

-- Devuelve los productos cuyo precio de venta quedó por debajo del costo nuevo.
create function public.admin_register_purchase(p_supplier uuid, p_invoice text, p_date date, p_items jsonb)
returns text[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_purchase uuid;
  below_cost text[];
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  if not exists (select 1 from public.suppliers where id = p_supplier and is_active) then
    raise exception 'SUPPLIER_REQUIRED' using errcode = '22023';
  end if;
  if p_date is null or p_date > current_date + 1
    or coalesce(jsonb_typeof(p_items), '') <> 'array'
    or jsonb_array_length(p_items) not between 1 and 1000
  then
    raise exception 'INVALID_PURCHASE' using errcode = '22023';
  end if;

  insert into public.purchases (supplier_id, invoice_number, purchased_on, total)
  select p_supplier, nullif(trim(p_invoice), ''), p_date,
    sum((item ->> 'quantity')::integer * (item ->> 'unitCost')::numeric(12, 2))
  from jsonb_array_elements(p_items) as item
  returning id into new_purchase;

  insert into public.purchase_items (purchase_id, variant_id, quantity, unit_cost)
  select new_purchase, (item ->> 'variantId')::uuid, (item ->> 'quantity')::integer, (item ->> 'unitCost')::numeric
  from jsonb_array_elements(p_items) as item;

  update public.inventory_variants variant
  set stock = variant.stock + item.quantity
  from public.purchase_items item
  where item.purchase_id = new_purchase and item.variant_id = variant.id;

  -- El costo del producto pasa a ser el de esta compra.
  update public.inventory_product_costs cost
  set cost_price = bought.unit_cost
  from (
    select variant.product_id, max(item.unit_cost) as unit_cost
    from public.purchase_items item
    join public.inventory_variants variant on variant.id = item.variant_id
    where item.purchase_id = new_purchase
    group by variant.product_id
  ) bought
  where cost.product_id = bought.product_id;

  select coalesce(array_agg(product.name order by product.name), '{}') into below_cost
  from public.inventory_products product
  join public.inventory_product_costs cost on cost.product_id = product.id
  where product.id in (
    select variant.product_id from public.purchase_items item
    join public.inventory_variants variant on variant.id = item.variant_id
    where item.purchase_id = new_purchase
  ) and (
    product.retail_price < cost.cost_price
    or exists (
      select 1 from public.inventory_wholesale_tiers tier
      where tier.product_id = product.id and tier.price < cost.cost_price
    )
  );
  return below_cost;
end;
$$;
revoke all on function public.admin_register_purchase(uuid, text, date, jsonb) from public, anon;
grant execute on function public.admin_register_purchase(uuid, text, date, jsonb) to authenticated;

create function public.admin_cancel_purchase(p_purchase uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  update public.purchases
  set cancelled_at = now(), cancelled_by = (select auth.uid())
  where id = p_purchase and cancelled_at is null;
  if not found then
    raise exception 'UNKNOWN_PURCHASE' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.purchase_items item
    join public.inventory_variants variant on variant.id = item.variant_id
    where item.purchase_id = p_purchase and variant.stock < item.quantity
  ) then
    raise exception 'STOCK_ALREADY_USED' using errcode = '22023';
  end if;
  update public.inventory_variants variant
  set stock = variant.stock - item.quantity
  from public.purchase_items item
  where item.purchase_id = p_purchase and item.variant_id = variant.id;
end;
$$;
revoke all on function public.admin_cancel_purchase(uuid) from public, anon;
grant execute on function public.admin_cancel_purchase(uuid) to authenticated;

commit;
