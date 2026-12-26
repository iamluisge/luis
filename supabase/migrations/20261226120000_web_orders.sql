-- Precio al por mayor desde 6 unidades también para quien compra sin cuenta,
-- y pedidos hechos en la página web.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run una sola vez.
begin;

create or replace function public.customer_prices(p_units integer, p_customer uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  is_staff boolean := (select public.has_staff_role(array['admin', 'employee', 'seller']));
  buyer public.customers;
  use_wholesale boolean;
begin
  if p_customer is not null and not is_staff then
    raise exception 'STAFF_REQUIRED' using errcode = '42501';
  end if;
  select * into buyer from public.customers
  where case
    when p_customer is not null then id = p_customer
    else profile_id = (select auth.uid())
  end;
  if buyer.id is not null and not buyer.is_active then
    return jsonb_build_object('code', null, 'price_type', 'retail', 'wholesale', false, 'prices', '{}'::jsonb);
  end if;
  use_wholesale := coalesce(buyer.price_type = 'wholesale', coalesce(p_units, 0) >= 6);
  return jsonb_build_object(
    'code', buyer.code,
    'address', concat_ws(', ', buyer.address, buyer.sector, buyer.municipality, buyer.province),
    'price_type', buyer.price_type,
    'wholesale', use_wholesale,
    -- Por producto: precios 1 a 4 (1 a 2, 3 a 5, 6 a 11, 12 o más unidades).
    'prices', case when use_wholesale then coalesce((
      select jsonb_object_agg(priced.product_id, priced.prices)
      from (
        select tier.product_id, jsonb_agg(tier.price order by tier.min_quantity) as prices
        from public.inventory_wholesale_tiers tier
        join public.inventory_products product on product.id = tier.product_id
        where product.is_listed or is_staff
        group by tier.product_id
        having count(*) = 4
      ) priced
    ), '{}'::jsonb) else '{}'::jsonb end
  );
end;
$$;
revoke all on function public.customer_prices(integer, uuid) from public;
grant execute on function public.customer_prices(integer, uuid) to anon, authenticated;

-- Pedidos ---------------------------------------------------------------------
alter table public.customer_orders
  add column number bigint generated always as identity unique,
  add column request_id uuid unique,
  add column wholesale boolean,
  add column total numeric(14, 2) check (total > 0),
  add column note text check (length(note) <= 500),
  -- Solo si el cliente recibe este pedido en otra dirección. Su dirección y su
  -- ruta de siempre no cambian. Vacío: se entrega en la dirección del cliente.
  add column delivery_province text,
  add column delivery_municipality text,
  add column delivery_sector text,
  add column delivery_address text,
  add column delivery_route_id uuid references public.delivery_routes(id),
  add constraint customer_orders_delivery_check check (
    num_nonnulls(delivery_province, delivery_municipality, delivery_sector, delivery_address, delivery_route_id) in (0, 5)
  ),
  add column resolved_by uuid references public.profiles(id) on delete set null;

-- El nombre y el precio se guardan como estaban al hacer el pedido.
create table public.customer_order_items (
  order_id uuid not null references public.customer_orders(id),
  variant_id uuid not null references public.inventory_variants(id),
  product_name text not null,
  option_name text not null,
  quantity integer not null check (quantity > 0),
  unit_price numeric(12, 2) not null check (unit_price > 0),
  primary key (order_id, variant_id)
);
create index customer_order_items_variant_idx on public.customer_order_items (variant_id);
create index customer_orders_status_idx on public.customer_orders (status, number desc);
alter table public.customer_order_items enable row level security;
revoke all on public.customer_order_items from anon, authenticated;
grant select on public.customer_orders, public.customer_order_items to authenticated;
create policy "Staff reads orders" on public.customer_orders for select to authenticated
  using ((select public.has_staff_role(array['admin', 'employee', 'seller'])));
create policy "Staff reads order items" on public.customer_order_items for select to authenticated
  using ((select public.has_staff_role(array['admin', 'employee', 'seller'])));

-- El cliente hace su pedido. Los precios se calculan aquí, no en el navegador, y
-- las unidades quedan apartadas. Repetir el mismo envío no duplica el pedido.
create function public.place_web_order(p_request uuid, p_items jsonb, p_total numeric, p_note text, p_delivery jsonb default null)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  buyer public.customers;
  new_order uuid;
  new_number bigint;
  order_units bigint;
  order_total numeric;
  use_wholesale boolean;
  temporary boolean := false;
  place_province text := trim(p_delivery ->> 'province');
  place_municipality text := trim(p_delivery ->> 'municipality');
  place_sector text := trim(p_delivery ->> 'sector');
  place_address text := trim(p_delivery ->> 'address');
begin
  select * into buyer from public.customers
  where profile_id = (select auth.uid()) for update;
  if buyer.id is null then
    raise exception 'CUSTOMER_REQUIRED' using errcode = '42501';
  end if;
  select number into new_number from public.customer_orders
  where request_id = p_request and customer_id = buyer.id;
  if found then
    return new_number;
  end if;
  if p_request is null
    or coalesce(jsonb_typeof(p_items), '') <> 'array'
    or jsonb_array_length(p_items) not between 1 and 300
    or exists (
      select 1 from jsonb_array_elements(p_items) item
      where coalesce((item ->> 'quantity')::integer, 0) not between 1 and 10000
    )
  then
    raise exception 'INVALID_ORDER' using errcode = '22023';
  end if;

  if p_delivery is not null then
    if coalesce(length(place_province), 0) not between 2 and 80
      or coalesce(length(place_municipality), 0) not between 2 and 80
      or coalesce(length(place_sector), 0) not between 2 and 80
      or coalesce(length(place_address), 0) not between 5 and 250
      or p_delivery ->> 'permanent' is null
    then
      raise exception 'INVALID_DELIVERY' using errcode = '22023';
    end if;
    temporary := not (p_delivery ->> 'permanent')::boolean;
    if not temporary then
      -- Se mudó: la ruta sale de la dirección nueva y no del listado anterior.
      update public.customers
      set province = place_province, municipality = place_municipality,
          sector = place_sector, address = place_address, imported_route_id = null
      where id = buyer.id;
    end if;
  end if;

  -- Siempre en el mismo orden, para que dos pedidos a la vez no se bloqueen.
  perform 1 from public.inventory_variants
  where id in (select (item ->> 'variantId')::uuid from jsonb_array_elements(p_items) item)
  order by id for update;
  if exists (
    select 1 from jsonb_array_elements(p_items) item
    left join public.inventory_variants variant on variant.id = (item ->> 'variantId')::uuid
    left join public.inventory_products product on product.id = variant.product_id and product.is_listed
    group by (item ->> 'variantId')::uuid
    having bool_or(product.id is null) or sum((item ->> 'quantity')::integer) > max(variant.stock)
  ) then
    raise exception 'OUT_OF_STOCK' using errcode = '22023';
  end if;

  select sum((item ->> 'quantity')::integer) into order_units from jsonb_array_elements(p_items) item;
  use_wholesale := coalesce(buyer.price_type = 'wholesale', order_units >= 6);

  insert into public.customer_orders (
    customer_id, request_id, units, wholesale, note,
    delivery_province, delivery_municipality, delivery_sector, delivery_address, delivery_route_id
  ) values (
    buyer.id, p_request, order_units, use_wholesale, nullif(trim(p_note), ''),
    case when temporary then place_province end,
    case when temporary then place_municipality end,
    case when temporary then place_sector end,
    case when temporary then place_address end,
    case when temporary then public.resolve_delivery_route(place_province, place_municipality) end
  )
  returning id, number into new_order, new_number;

  insert into public.customer_order_items (order_id, variant_id, product_name, option_name, quantity, unit_price)
  select new_order, line.variant_id, line.name, line.option_name, line.quantity,
    case when use_wholesale then least(line.retail_price, coalesce((
      select tier.price from public.inventory_wholesale_tiers tier
      where tier.product_id = line.product_id and tier.min_quantity <= line.product_units
      order by tier.min_quantity desc limit 1
    ), line.retail_price)) else line.retail_price end
  from (
    select variant.id as variant_id, product.id as product_id, product.name, product.retail_price,
      concat_ws(' · ', nullif(variant.color, ''), nullif(variant.design, ''), nullif(variant.size, '')) as option_name,
      asked.quantity, sum(asked.quantity) over (partition by product.id) as product_units
    from (
      select (item ->> 'variantId')::uuid as id, sum((item ->> 'quantity')::integer)::integer as quantity
      from jsonb_array_elements(p_items) item group by 1
    ) asked
    join public.inventory_variants variant on variant.id = asked.id
    join public.inventory_products product on product.id = variant.product_id
  ) line;

  select sum(quantity * unit_price) into order_total
  from public.customer_order_items where order_id = new_order;
  -- El cliente nunca paga un total distinto del que vio.
  if order_total is distinct from round(p_total, 2) then
    raise exception 'PRICE_CHANGED' using errcode = '22023';
  end if;
  update public.customer_orders set total = order_total where id = new_order;
  update public.inventory_variants variant
  set stock = variant.stock - item.quantity
  from public.customer_order_items item
  where item.order_id = new_order and item.variant_id = variant.id;
  return new_number;
end;
$$;
revoke all on function public.place_web_order(uuid, jsonb, numeric, text, jsonb) from public, anon;
grant execute on function public.place_web_order(uuid, jsonb, numeric, text, jsonb) to authenticated;

-- Entregado: decide el tipo de cliente si es su primera compra.
-- Cancelado: las unidades vuelven a las existencias.
create function public.staff_resolve_order(p_order uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (select public.has_staff_role(array['admin', 'employee', 'seller'])) then
    raise exception 'STAFF_REQUIRED' using errcode = '42501';
  end if;
  if p_status is null or p_status not in ('delivered', 'cancelled') then
    raise exception 'INVALID_STATUS' using errcode = '22023';
  end if;
  update public.customer_orders
  set status = p_status, resolved_by = (select auth.uid())
  where id = p_order and status = 'pending';
  if not found then
    raise exception 'ORDER_ALREADY_RESOLVED' using errcode = '22023';
  end if;
  if p_status = 'cancelled' then
    update public.inventory_variants variant
    set stock = variant.stock + item.quantity
    from public.customer_order_items item
    where item.order_id = p_order and item.variant_id = variant.id;
  end if;
end;
$$;
revoke all on function public.staff_resolve_order(uuid, text) from public, anon;
grant execute on function public.staff_resolve_order(uuid, text) to authenticated;

commit;
