-- Winkel: puntos del cliente, cupones, reporte con envíos, mensaje a quien lleva 15 días sin comprar
-- y entregas con la devuelta del cliente.
-- Va después de 20261226340000_four_marks.sql. Se puede repetir sin problema.
begin;

-- Puntos ----------------------------------------------------------------------
-- Cada RD$100 facturados en productos (sin el envío) dan 1 punto, y cada punto vale RD$1.
-- Se usan desde 1,000 acumulados. Cada movimiento es una línea: el saldo es la suma.
create table if not exists public.customer_points (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers(id) on delete cascade,
  amount integer not null check (amount <> 0),
  -- earned: por su factura; removed: devolvió o se anuló; redeemed: los usó; returned: volvieron; adjusted: a mano.
  kind text not null check (kind in ('earned', 'removed', 'redeemed', 'returned', 'adjusted')),
  order_id uuid references public.customer_orders(id) on delete set null,
  note text check (length(note) <= 300),
  created_at timestamptz not null default clock_timestamp(),
  created_by_name text
);
create index if not exists customer_points_customer_idx on public.customer_points (customer_id);
create index if not exists customer_points_order_idx on public.customer_points (order_id);
alter table public.customer_points enable row level security;
revoke all on public.customer_points from anon, authenticated;

create or replace function public.points_minimum()
returns integer language sql immutable set search_path = '' as $$ select 1000; $$;
revoke all on function public.points_minimum() from public, anon, authenticated;

create or replace function public.points_balance(p_customer uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(amount), 0)::integer from public.customer_points where customer_id = p_customer;
$$;
revoke all on function public.points_balance(uuid) from public, anon, authenticated;

-- Cupones ---------------------------------------------------------------------
create table if not exists public.coupons (
  id uuid primary key default gen_random_uuid(),
  code text not null check (code ~ '^[A-Z0-9Ñ-]{3,20}$'),
  kind text not null check (kind in ('percent', 'amount')),
  value numeric(12, 2) not null check (value > 0 and (kind = 'amount' or value <= 100)),
  -- Compra mínima en productos.
  minimum numeric(12, 2) not null default 0 check (minimum >= 0),
  include_offers boolean not null default false,
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  max_uses integer check (max_uses > 0),
  per_customer integer check (per_customer > 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  check (ends_at > starts_at)
);
create unique index if not exists coupons_active_code_idx on public.coupons (code) where is_active;
alter table public.coupons enable row level security;
revoke all on public.coupons from anon, authenticated;

alter table public.customer_orders
  add column if not exists use_points boolean not null default false,
  add column if not exists points_used integer not null default 0 check (points_used >= 0),
  add column if not exists coupon_id uuid references public.coupons(id) on delete set null,
  add column if not exists coupon_code text,
  add column if not exists coupon_discount numeric(12, 2) not null default 0 check (coupon_discount >= 0);
create index if not exists customer_orders_coupon_idx on public.customer_orders (coupon_id) where coupon_id is not null;
-- Con puntos, un pedido con envío gratis puede quedar en cero.
alter table public.customer_orders drop constraint if exists customer_orders_total_check;
alter table public.customer_orders add constraint customer_orders_total_check check (total >= 0);

-- Por qué un cupón no vale en ese pedido; nulo si vale. La compra mínima se mira aparte.
create or replace function public.coupon_problem(p_coupon uuid, p_order uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when not coupon.is_active or coupon.ends_at <= now() then 'COUPON_ENDED'
    when coupon.starts_at > now() then 'COUPON_NOT_STARTED'
    when used.total >= coupon.max_uses then 'COUPON_SOLD_OUT'
    when used.mine >= coupon.per_customer then 'COUPON_USED'
    when (select sum(item.quantity * item.unit_price) filter (where coupon.include_offers or not item.on_offer)
      from public.customer_order_items item where item.order_id = placed.id) is null then 'COUPON_ONLY_OFFERS'
    when placed.coupon_id = coupon.id and placed.coupon_discount = 0 then 'COUPON_MINIMUM'
  end
  from public.coupons coupon
  cross join public.customer_orders placed
  cross join lateral (
    select count(*) as total, count(*) filter (where other.customer_id = placed.customer_id) as mine
    from public.customer_orders other
    where other.coupon_id = coupon.id and other.id <> placed.id and other.coupon_discount > 0
      and other.status not in ('reserved', 'voided', 'cancelled', 'expired')
  ) used
  where coupon.id = p_coupon and placed.id = p_order;
$$;
revoke all on function public.coupon_problem(uuid, uuid) from public, anon, authenticated;

-- Último paso del precio: primero el cupón y después los puntos, solo sobre los productos.
-- "p_subtotal" ya trae restados los combos y "p_regular" es lo que no está en oferta. En un pedido
-- confirmado se respeta lo que ya se le dio, y con "p_keep" también si ya no llega a la compra mínima.
create or replace function public.apply_order_benefits(p_order uuid, p_subtotal numeric, p_regular numeric, p_keep boolean default false)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  placed public.customer_orders;
  coupon public.coupons;
  base numeric;
  off numeric := 0;
  points integer := 0;
  balance integer;
begin
  select * into placed from public.customer_orders where id = p_order;
  if placed.coupon_id is not null then
    -- Dos clientes no pueden gastar a la vez el último uso.
    select * into coupon from public.coupons where id = placed.coupon_id for update;
    base := case when coupon.include_offers then p_subtotal else p_regular end;
    -- Al volver a calcular, "COUPON_MINIMUM" solo recuerda la vez anterior.
    if (p_keep or base >= coupon.minimum)
      and (placed.status <> 'reserved' or coalesce(public.coupon_problem(coupon.id, p_order), 'COUPON_MINIMUM') = 'COUPON_MINIMUM')
    then
      base := greatest(least(base, p_subtotal - placed.discount), 0);
      off := case coupon.kind when 'percent' then round(base * coupon.value / 100, 2) else least(coupon.value, base) end;
    end if;
  end if;
  if placed.use_points then
    if placed.status = 'reserved' then
      perform 1 from public.customers where id = placed.customer_id for update;
      balance := public.points_balance(placed.customer_id);
      points := case when balance >= public.points_minimum() then balance else 0 end;
    else
      points := placed.points_used;
    end if;
    points := least(points, floor(greatest(p_subtotal - placed.discount - off, 0))::integer);
  end if;
  update public.customer_orders
  set coupon_discount = off, points_used = points, total = p_subtotal - discount - off - points + shipping_cost
  where id = p_order;
end;
$$;
revoke all on function public.apply_order_benefits(uuid, numeric, numeric, boolean) from public, anon, authenticated;

create or replace function public.price_order(p_order uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  order_units integer;
  use_wholesale boolean;
  subtotal numeric;
  regular numeric;
  rate numeric;
  moment timestamptz;
  promotion record;
  bought integer;
  gifts integer;
  free_units integer;
  -- Unidades ya regaladas de cada producto.
  gifted jsonb := '{}'::jsonb;
  earned jsonb := '[]'::jsonb;
  gift_total integer := 0;
begin
  select coalesce(confirmed_at, now()) into moment from public.customer_orders where id = p_order;
  select sum(quantity) into order_units from public.customer_order_items where order_id = p_order;

  for promotion in
    select offered.*, exists (
      select 1 from public.promotion_products where promotion_id = offered.id and product_id = offered.gift_product_id
    ) as same_product
    from public.promotions offered
    where offered.starts_at <= moment and (offered.ends_at is null or offered.ends_at > moment)
    order by offered.created_at
  loop
    select
      coalesce(sum(line.quantity) filter (where exists (
        select 1 from public.promotion_products where promotion_id = promotion.id and product_id = variant.product_id
      )), 0),
      coalesce(sum(line.quantity) filter (where variant.product_id = promotion.gift_product_id), 0)
        - coalesce((gifted ->> promotion.gift_product_id::text)::integer, 0)
    into bought, gifts
    from public.customer_order_items line
    join public.inventory_variants variant on variant.id = line.variant_id
    where line.order_id = p_order;
    if promotion.same_product then
      -- "Compra 2 y lleva 1" del mismo producto: el tercero es el gratis.
      free_units := least(gifts, bought / (promotion.buy_quantity + promotion.gift_quantity) * promotion.gift_quantity
        + greatest(bought % (promotion.buy_quantity + promotion.gift_quantity) - promotion.buy_quantity, 0));
      bought := bought - free_units;
    else
      free_units := least(gifts, bought / promotion.buy_quantity * promotion.gift_quantity);
    end if;
    if bought >= promotion.buy_quantity then
      earned := earned || jsonb_build_object(
        'id', promotion.id, 'name', promotion.name, 'product_id', promotion.gift_product_id, 'units', free_units,
        'missing', greatest(bought / promotion.buy_quantity * promotion.gift_quantity - free_units, 0), 'price', promotion.gift_price
      );
      gifted := gifted || jsonb_build_object(
        promotion.gift_product_id::text, coalesce((gifted ->> promotion.gift_product_id::text)::integer, 0) + free_units
      );
      gift_total := gift_total + free_units;
    end if;
  end loop;

  select coalesce(customer.price_type = 'wholesale', order_units - gift_total >= 6) into use_wholesale
  from public.customer_orders placed
  join public.customers customer on customer.id = placed.customer_id
  where placed.id = p_order;

  update public.customer_order_items item
  set product_name = priced.name,
      option_name = priced.option_name,
      on_offer = priced.offer_price is not null,
      unit_price = case when use_wholesale then least(priced.offer_price, priced.retail_price, coalesce((
        select tier.price from public.inventory_wholesale_tiers tier
        where tier.product_id = priced.product_id
          and tier.min_quantity <= greatest(priced.product_units - coalesce((gifted ->> priced.product_id::text)::integer, 0), 1)
        order by tier.min_quantity desc limit 1
      ), priced.retail_price)) else least(priced.offer_price, priced.retail_price) end
  from (
    select line.variant_id, product.id as product_id, product.name, product.retail_price,
      public.current_offer(product.offer_price, product.offer_starts_at, product.offer_ends_at, moment) as offer_price,
      concat_ws(' · ', nullif(variant.color, ''), nullif(variant.design, ''), nullif(variant.size, '')) as option_name,
      sum(line.quantity) over (partition by product.id) as product_units
    from public.customer_order_items line
    join public.inventory_variants variant on variant.id = line.variant_id
    join public.inventory_products product on product.id = variant.product_id
    where line.order_id = p_order
  ) priced
  where item.order_id = p_order and item.variant_id = priced.variant_id;

  select sum(quantity * unit_price), coalesce(sum(quantity * unit_price) filter (where not on_offer), 0)
  into subtotal, regular
  from public.customer_order_items where order_id = p_order;

  -- Todas las opciones de un producto cuestan lo mismo.
  select coalesce(jsonb_agg((entry - 'price') || jsonb_build_object('amount', amount)), '[]'::jsonb),
    regular - coalesce(sum(amount) filter (where not on_offer), 0)
  into earned, regular
  from (
    select entry, coalesce(line.on_offer, true) as on_offer,
      round(greatest(coalesce(line.unit_price, 0) - (entry ->> 'price')::numeric, 0) * (entry ->> 'units')::integer, 2) as amount
    from jsonb_array_elements(earned) entry
    left join lateral (
      select item.unit_price, item.on_offer from public.customer_order_items item
      join public.inventory_variants variant on variant.id = item.variant_id
      where item.order_id = p_order and variant.product_id = (entry ->> 'product_id')::uuid limit 1
    ) line on true
  ) counted;
  select subtotal - coalesce(sum((entry ->> 'amount')::numeric), 0) into subtotal from jsonb_array_elements(earned) entry;

  select public.delivery_rate(
    case when placed.delivery_address is not null then placed.delivery_province else customer.province end,
    case when placed.delivery_address is not null then placed.delivery_municipality else customer.municipality end
  ) into rate
  from public.customer_orders placed
  join public.customers customer on customer.id = placed.customer_id
  where placed.id = p_order;

  update public.customer_orders
  set units = order_units, wholesale = use_wholesale, gift_units = gift_total, promotions = earned,
      promo_discount = (select coalesce(sum((entry ->> 'amount')::numeric), 0) from jsonb_array_elements(earned) entry),
      -- Un descuento a mano que ya no cabe en lo que queda del pedido no se aplica.
      discount = case
        when discount_override is not null then case when discount_override < subtotal then discount_override else 0 end
        when regular >= 10000 then round(regular * 0.05, 2) else 0 end,
      shipping_cost = coalesce(shipping_override, case when regular >= 10000 then 0 else rate end, 0)
  where id = p_order;
  perform public.apply_order_benefits(p_order, subtotal, regular);
end;
$$;

create or replace function public.admin_edit_order(p_order uuid, p_changes jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  placed public.customer_orders;
  edited public.customer_orders;
  change record;
  line public.customer_order_items;
  delta integer;
  notice uuid;
  store_fault boolean := true;
  added boolean := false;
  changed boolean := false;
  old_prices jsonb;
  subtotal numeric;
  regular numeric;
  settled numeric;
  kept jsonb;
  promo numeric;
begin
  perform public.require_order_staff(array['admin']);
  select * into placed from public.customer_orders
  where id = p_order and status in ('confirmed', 'collecting', 'preparing', 'packed') for update;
  if not found then
    raise exception 'WRONG_STATUS' using errcode = '22023';
  end if;
  if exists (select 1 from public.customer_order_payments where order_id = p_order and status = 'submitted') then
    raise exception 'TRANSFER_IN_REVIEW' using errcode = '22023';
  end if;
  select jsonb_object_agg(variant_id, unit_price) into old_prices from public.customer_order_items where order_id = p_order;
  notice := public.add_order_notice(p_order);

  for change in
    select * from jsonb_to_recordset(p_changes) as item(variant_id uuid, quantity integer, reason text) order by item.variant_id
  loop
    if change.quantity is null or change.quantity not between 0 and 100000 then
      raise exception 'INVALID_QUANTITY' using errcode = '22023';
    end if;
    select * into line from public.customer_order_items where order_id = p_order and variant_id = change.variant_id;
    delta := change.quantity - coalesce(line.quantity, 0);
    continue when delta = 0;
    changed := true;
    if delta > 0 then
      added := true;
      update public.inventory_variants set stock = stock - delta where id = change.variant_id and stock >= delta;
      if not found then
        raise exception 'OUT_OF_STOCK' using errcode = '22023';
      end if;
      -- "price_order" pone el nombre y el precio.
      insert into public.customer_order_items (order_id, variant_id, product_name, option_name, quantity, unit_price)
      select p_order, variant.id, product.name, '', change.quantity, product.retail_price
      from public.inventory_variants variant
      join public.inventory_products product on product.id = variant.product_id
      where variant.id = change.variant_id
      on conflict (order_id, variant_id) do update set quantity = excluded.quantity;
    else
      store_fault := store_fault and change.reason in ('unavailable', 'damaged', 'mistake');
      -- Lo que no apareció o está dañado no se puede volver a vender.
      if change.reason in ('mistake', 'customer') then
        update public.inventory_variants set stock = stock - delta where id = change.variant_id;
      end if;
      if change.quantity = 0 then
        delete from public.customer_order_items where order_id = p_order and variant_id = change.variant_id;
      else
        update public.customer_order_items set scanned = least(scanned, change.quantity), quantity = change.quantity
        where order_id = p_order and variant_id = change.variant_id;
      end if;
    end if;
    insert into public.order_changes (order_id, notice_id, variant_id, product_name, option_name, quantity, reason, created_by_name)
    select p_order, notice, variant.id, product.name,
      concat_ws(' · ', nullif(variant.color, ''), nullif(variant.design, ''), nullif(variant.size, '')),
      delta, case when delta < 0 then change.reason end,
      (select full_name from public.profiles where id = (select auth.uid()))
    from public.inventory_variants variant
    join public.inventory_products product on product.id = variant.product_id
    where variant.id = change.variant_id;
  end loop;
  if not changed then
    raise exception 'NO_CHANGES' using errcode = '22023';
  end if;
  if not exists (select 1 from public.customer_order_items where order_id = p_order) then
    raise exception 'LAST_ITEM' using errcode = '22023';
  end if;

  perform public.price_order(p_order);
  -- Si lo que falta fue por la tienda, el cliente no pierde sus precios, su descuento ni su envío.
  if store_fault then
    update public.customer_order_items
    set unit_price = least(unit_price, coalesce((old_prices ->> variant_id::text)::numeric, unit_price))
    where order_id = p_order;
    select sum(quantity * unit_price), coalesce(sum(quantity * unit_price) filter (where not on_offer), 0)
    into subtotal, regular from public.customer_order_items where order_id = p_order;
    -- El regalo de un combo que la tienda no pudo completar sigue siendo gratis.
    select coalesce(jsonb_agg(entry || jsonb_build_object('units', units, 'missing', 0, 'amount', amount)), '[]'::jsonb),
      coalesce(sum(amount), 0)
    into kept, promo
    from (
      select entry, units, round((entry ->> 'amount')::numeric * units / (entry ->> 'units')::integer, 2) as amount
      from jsonb_array_elements(placed.promotions) entry
      cross join lateral (
        select least((entry ->> 'units')::integer, coalesce(sum(item.quantity), 0)::integer) as units
        from public.customer_order_items item
        join public.inventory_variants variant on variant.id = item.variant_id
        where item.order_id = p_order and variant.product_id = (entry ->> 'product_id')::uuid
      ) still
      where (entry ->> 'units')::integer > 0 and units > 0
    ) gifts;
    update public.customer_orders
    set promotions = kept, promo_discount = promo,
        gift_units = (select coalesce(sum((entry ->> 'units')::integer), 0) from jsonb_array_elements(kept) entry)
    where id = p_order and promo_discount < promo;
    select subtotal - promo_discount, greatest(regular - promo_discount, 0) into subtotal, regular
    from public.customer_orders where id = p_order;
    update public.customer_orders
    set wholesale = wholesale or placed.wholesale,
        shipping_cost = least(shipping_cost, placed.shipping_cost),
        discount = case
          when discount_override is not null then discount
          when placed.discount > 0 or regular >= 10000 then round(regular * 0.05, 2) else 0 end
    where id = p_order;
    perform public.apply_order_benefits(p_order, subtotal, regular, true);
  end if;

  select * into edited from public.customer_orders where id = p_order;
  settled := edited.paid + case when edited.delivery_method = 'agency' then edited.transfer_amount else 0 end;
  -- El envío por agencia se paga antes: lo que se agregue va en un pedido nuevo.
  if edited.delivery_method = 'agency' and edited.total > settled then
    raise exception 'AGENCY_PAID' using errcode = '22023';
  end if;
  update public.customer_orders
  set transfer_amount = case when delivery_method = 'agency' then transfer_amount else least(transfer_amount, greatest(total - paid, 0)) end,
      -- Lo que se agrega a un paquete cerrado hay que leerlo y empacarlo otra vez.
      status = case when status = 'packed' and added then 'preparing' else status end
  where id = p_order;
  return jsonb_build_object('total', edited.total, 'refund', greatest(settled - edited.total, 0), 'repack', placed.status = 'packed' and added);
end;
$$;

create or replace function public.cart_json(p_order uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', placed.id, 'number', placed.number, 'created_at', placed.created_at,
    'units', placed.units, 'wholesale', placed.wholesale, 'total', placed.total, 'source', placed.source,
    'discount', placed.discount, 'shipping_cost', placed.shipping_cost, 'promo_discount', placed.promo_discount,
    'promotions', (
      select coalesce(jsonb_agg(entry || jsonb_build_object(
        'gift', gift.name,
        -- Con qué opciones puede completar su regalo.
        'variants', (
          select coalesce(jsonb_agg(jsonb_build_object(
            'id', option.id, 'name', concat_ws(' · ', nullif(option.color, ''), nullif(option.design, ''), nullif(option.size, '')),
            'stock', option.stock, 'quantity', coalesce(line.quantity, 0)
          ) order by option.color, option.design, option.size), '[]'::jsonb)
          from public.inventory_variants option
          left join public.customer_order_items line on line.order_id = placed.id and line.variant_id = option.id
          where option.product_id = gift.id and option.stock > 0 and (entry ->> 'missing')::integer > 0
            and (gift.is_listed or (select public.has_staff_role(array['admin', 'seller'])))
        )
      )), '[]'::jsonb)
      from jsonb_array_elements(placed.promotions) entry
      join public.inventory_products gift on gift.id = (entry ->> 'product_id')::uuid
    ),
    'credit', public.credit_balance(placed.customer_id),
    'points', greatest(public.points_balance(placed.customer_id), 0), 'points_minimum', public.points_minimum(),
    'use_points', placed.use_points, 'points_used', placed.points_used, 'coupon_discount', placed.coupon_discount,
    'coupon', (
      select jsonb_build_object('code', coupon.code, 'problem', public.coupon_problem(coupon.id, placed.id))
      from public.coupons coupon where coupon.id = placed.coupon_id
    ),
    'paid', placed.paid, 'shipping_override', placed.shipping_override, 'discount_override', placed.discount_override,
    'note', placed.note, 'province', customer.province, 'municipality', customer.municipality,
    'delivery', case when placed.delivery_address is not null then jsonb_build_object(
      'province', placed.delivery_province, 'municipality', placed.delivery_municipality,
      'sector', placed.delivery_sector, 'address', placed.delivery_address
    ) end,
    'items', (
      select jsonb_agg(jsonb_build_object(
        'variant_id', variant.id, 'product_id', variant.product_id,
        'color', variant.color, 'design', variant.design, 'size', variant.size,
        'product_name', item.product_name, 'option_name', item.option_name,
        'quantity', item.quantity, 'unit_price', item.unit_price, 'on_offer', item.on_offer,
        'available', variant.stock + item.quantity
      ) order by item.product_name, item.option_name)
      from public.customer_order_items item
      join public.inventory_variants variant on variant.id = item.variant_id
      where item.order_id = placed.id
    )
  )
  from public.customer_orders placed
  join public.customers customer on customer.id = placed.customer_id
  where placed.id = p_order;
$$;

create or replace function public.order_receipt(p_token uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'number', placed.number, 'invoice_number', placed.invoice_number, 'status', placed.status,
    'name', customer.first_name, 'customer', concat_ws(' ', customer.first_name, customer.last_name), 'code', customer.code,
    'date', coalesce(placed.collected_at, placed.confirmed_at, placed.created_at),
    'units', placed.units, 'discount', placed.discount, 'coupon_code', placed.coupon_code, 'coupon_discount', placed.coupon_discount, 'points_used', placed.points_used, 'promotions', placed.promotions, 'delivery_date', placed.delivery_date, 'shipping_cost', placed.shipping_cost, 'total', placed.total,
    'paid', placed.paid + case when placed.delivery_method = 'agency' then placed.transfer_amount else 0 end,
    -- Se descuenta solo al confirmar: sin él, la cuenta de un apartado cobraría de más.
    'credit', case when placed.status = 'reserved' then greatest(0, least(public.credit_balance(placed.customer_id), placed.total - placed.paid)) else 0 end,
    'seller', case when placed.source = 'web' then 'Página web' else placed.seller_name end,
    'route', case when placed.delivery_method = 'agency' then 'ENVÍO POR AGENCIA' else (
      select route.name from public.delivery_routes route
      where route.id = case when placed.delivery_address is not null then placed.delivery_route_id else customer.route_id end
    ) end,
    -- Si ya mandó dónde recibe. Por agencia no hace falta.
    'located', case when placed.delivery_method = 'agency' then null else case when placed.delivery_address is not null then placed.located_at else customer.located_at end is not null end,
    'items', (
      select jsonb_agg(jsonb_build_object(
        'product_name', item.product_name, 'option_name', item.option_name,
        'color', nullif(variant.color, ''), 'design', nullif(variant.design, ''), 'size', nullif(variant.size, ''),
        -- Las del color (o diseño) y, si no tiene propias, las del producto.
        'photos', (
          select coalesce(jsonb_agg(photo.storage_path order by photo.sort_order), '[]'::jsonb)
          from (
            select image.storage_path, image.sort_order, image.color = own.color as is_own, bool_or(image.color = own.color) over () as has_own
            from public.inventory_variant_images image
            cross join (select coalesce(nullif(variant.color, ''), variant.design) as color) own
            where image.product_id = variant.product_id
          ) photo
          where photo.is_own or not photo.has_own
        ),
        'quantity', item.quantity, 'unit_price', item.unit_price
      ) order by item.product_name, item.option_name)
      from public.customer_order_items item
      left join public.inventory_variants variant on variant.id = item.variant_id
      where item.order_id = placed.id
    ),
    'changes', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'notice_id', change.notice_id, 'product_name', change.product_name, 'option_name', change.option_name,
        'quantity', change.quantity, 'reason', change.reason
      ) order by change.created_at, change.product_name), '[]'::jsonb)
      from public.order_changes change where change.order_id = placed.id
    )
  )
  from public.customer_orders placed
  join public.customers customer on customer.id = placed.customer_id
  where placed.public_token = p_token
    and placed.units is not null
    and placed.status in ('reserved', 'confirmed', 'collecting', 'preparing', 'packed', 'shipped', 'received', 'delivered');
$$;

-- Los puntos que da una factura, sin lo que devolvió. Se ajusta solo si algo cambia.
create or replace function public.sync_earned_points(p_order uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  placed public.customer_orders;
  sold numeric;
  returned numeric;
  target integer := 0;
  had integer;
begin
  select * into placed from public.customer_orders where id = p_order;
  select coalesce(sum(amount), 0) into had from public.customer_points where order_id = p_order and kind in ('earned', 'removed');
  if placed.status in ('received', 'delivered') then
    select sum(quantity * unit_price) into sold from public.customer_order_items where order_id = p_order;
    select coalesce(sum(item.collected * line.unit_price), 0) into returned
    from public.order_returns asked
    join public.order_return_items item on item.return_id = asked.id
    join public.customer_order_items line on line.order_id = asked.order_id and line.variant_id = item.variant_id
    where asked.order_id = p_order and asked.status in ('collected', 'received');
    target := greatest(floor((placed.total - placed.shipping_cost) * (1 - returned / nullif(sold, 0)) / 100), 0);
  end if;
  if coalesce(target, 0) <> had then
    insert into public.customer_points (customer_id, amount, kind, order_id)
    values (placed.customer_id, coalesce(target, 0) - had, case when coalesce(target, 0) > had then 'earned' else 'removed' end, p_order);
  end if;
end;
$$;
revoke all on function public.sync_earned_points(uuid) from public, anon, authenticated;

-- Al confirmar se gastan los puntos usados; si se anula, se cancela o vuelve a apartado, regresan.
create or replace function public.sync_points_after_order()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  target integer := case when new.status in ('reserved', 'voided', 'cancelled', 'expired') then 0 else new.points_used end;
  spent integer;
begin
  select coalesce(-sum(amount), 0) into spent from public.customer_points where order_id = new.id and kind in ('redeemed', 'returned');
  if target <> spent then
    insert into public.customer_points (customer_id, amount, kind, order_id)
    values (new.customer_id, spent - target, case when target > spent then 'redeemed' else 'returned' end, new.id);
  end if;
  if (new.status in ('received', 'delivered')) <> (old.status in ('received', 'delivered')) then
    perform public.sync_earned_points(new.id);
  end if;
  return null;
end;
$$;
revoke all on function public.sync_points_after_order() from public, anon, authenticated;
drop trigger if exists sync_points_after_order on public.customer_orders;
create trigger sync_points_after_order
  after update of status, points_used on public.customer_orders
  for each row when (new.status <> old.status or new.points_used <> old.points_used)
  execute function public.sync_points_after_order();

-- Una devolución quita los puntos de lo devuelto, si esa factura los dio.
create or replace function public.sync_points_after_return()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  returned_order uuid;
begin
  if tg_table_name = 'order_returns' then
    returned_order := new.order_id;
  else
    select order_id into returned_order from public.order_returns where id = new.return_id;
  end if;
  if exists (select 1 from public.customer_points where order_id = returned_order and kind = 'earned') then
    perform public.sync_earned_points(returned_order);
  end if;
  return null;
end;
$$;
revoke all on function public.sync_points_after_return() from public, anon, authenticated;
drop trigger if exists sync_points_after_return on public.order_returns;
create trigger sync_points_after_return after update of status on public.order_returns
  for each row execute function public.sync_points_after_return();
drop trigger if exists sync_points_after_return on public.order_return_items;
create trigger sync_points_after_return after update of collected on public.order_return_items
  for each row execute function public.sync_points_after_return();

-- Poner o quitar el cupón y los puntos del apartado: el cliente en la web o el personal por él.
-- Nulo deja lo que había; un cupón vacío lo quita.
create or replace function public.set_cart_benefits(p_points boolean default null, p_coupon text default null, p_customer uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  buyer public.customers := public.cart_customer(p_customer);
  cart public.customer_orders;
  wanted public.coupons;
  asked text := upper(regexp_replace(p_coupon, '\s', '', 'g'));
  problem text;
begin
  select * into cart from public.customer_orders where customer_id = buyer.id and status = 'reserved' for update;
  if cart.id is null or (cart.paid = 0 and cart.created_at <= now() - interval '9 days') then
    raise exception 'CART_EXPIRED' using errcode = '22023';
  end if;
  if p_points and public.points_balance(buyer.id) < public.points_minimum() then
    raise exception 'POINTS_MINIMUM' using errcode = '22023';
  end if;
  if asked <> '' then
    select * into wanted from public.coupons where code = asked order by is_active desc, created_at desc limit 1;
    if wanted.id is null then
      raise exception 'COUPON_UNKNOWN' using errcode = '22023';
    end if;
  end if;
  if p_customer is not null then
    perform public.take_cart(cart.id);
  end if;
  update public.customer_orders
  set use_points = coalesce(p_points, use_points),
      coupon_id = case when asked is null then coupon_id else wanted.id end,
      coupon_code = case when asked is null then coupon_code else wanted.code end
  where id = cart.id;
  perform public.price_order(cart.id);
  if asked <> '' then
    problem := public.coupon_problem(wanted.id, cart.id);
    if problem is not null then
      raise exception '%', problem using errcode = '22023', detail = wanted.minimum::text;
    end if;
  end if;
  if (p_points or asked <> '') and exists (select 1 from public.customer_orders where id = cart.id and total < paid) then
    raise exception 'BELOW_DEPOSIT' using errcode = '22023';
  end if;
  return public.cart_json(cart.id);
end;
$$;
revoke all on function public.set_cart_benefits(boolean, text, uuid) from public, anon;
grant execute on function public.set_cart_benefits(boolean, text, uuid) to authenticated;

create or replace function public.points_movements(p_customer uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', moved.id, 'amount', moved.amount, 'kind', moved.kind, 'note', moved.note, 'created_at', moved.created_at,
    'created_by_name', moved.created_by_name, 'order_number', moved.number
  ) order by moved.created_at desc), '[]'::jsonb)
  from (
    select entry.*, placed.number from public.customer_points entry
    left join public.customer_orders placed on placed.id = entry.order_id
    where entry.customer_id = p_customer order by entry.created_at desc limit 50
  ) moved;
$$;
revoke all on function public.points_movements(uuid) from public, anon, authenticated;

-- El cliente ve sus puntos en su cuenta.
create or replace function public.my_points()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('balance', greatest(public.points_balance(customer.id), 0), 'minimum', public.points_minimum(),
    'movements', (select coalesce(jsonb_agg(entry - 'note' - 'created_by_name'), '[]'::jsonb) from jsonb_array_elements(public.points_movements(customer.id)) entry))
  from public.customers customer where customer.profile_id = (select auth.uid());
$$;
revoke all on function public.my_points() from public, anon;
grant execute on function public.my_points() to authenticated;

create or replace function public.admin_points(p_search text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  term text := lower(trim(coalesce(p_search, '')));
begin
  perform public.require_order_staff(array['admin']);
  return (
    select coalesce(jsonb_agg(to_jsonb(shown)), '[]'::jsonb) from (
      select customer.id, customer.code, concat_ws(' ', customer.first_name, customer.last_name) as customer, customer.phone,
        public.points_balance(customer.id) as balance, public.points_movements(customer.id) as movements
      from public.customers customer
      where case when term = '' then customer.id in (select customer_id from public.customer_points)
        else position(term in lower(concat_ws(' ', customer.first_name, customer.last_name, customer.code, customer.phone))) > 0 end
      order by balance desc, customer
      limit case when term = '' then 200 else 20 end
    ) shown
  );
end;
$$;
revoke all on function public.admin_points(text) from public, anon;
grant execute on function public.admin_points(text) to authenticated;

create or replace function public.admin_adjust_points(p_customer uuid, p_amount integer, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin']);
  perform 1 from public.customers where id = p_customer for update;
  if not found or p_amount is null or p_amount = 0 or abs(p_amount) > 1000000 or coalesce(length(trim(p_note)), 0) not between 3 and 300 then
    raise exception 'INVALID_POINTS' using errcode = '22023';
  end if;
  if p_amount < 0 and public.points_balance(p_customer) + p_amount < 0 then
    raise exception 'POINTS_SPENT' using errcode = '22023';
  end if;
  insert into public.customer_points (customer_id, amount, kind, note, created_by_name)
  values (p_customer, p_amount, 'adjusted', trim(p_note), (select full_name from public.profiles where id = (select auth.uid())));
end;
$$;
revoke all on function public.admin_adjust_points(uuid, integer, text) from public, anon;
grant execute on function public.admin_adjust_points(uuid, integer, text) to authenticated;

create or replace function public.admin_coupons()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin']);
  return (
    select coalesce(jsonb_agg(to_jsonb(listed) order by listed.is_active desc, listed.created_at desc), '[]'::jsonb)
    from (
      select coupon.*, count(placed.id) as uses, coalesce(sum(placed.coupon_discount), 0) as given
      from public.coupons coupon
      left join public.customer_orders placed on placed.coupon_id = coupon.id and placed.coupon_discount > 0
        and placed.status not in ('reserved', 'voided', 'cancelled', 'expired')
      group by coupon.id
      order by coupon.is_active desc, coupon.created_at desc
      limit 200
    ) listed
  );
end;
$$;
revoke all on function public.admin_coupons() from public, anon;
grant execute on function public.admin_coupons() to authenticated;

create or replace function public.admin_add_coupon(
  p_code text, p_kind text, p_value numeric, p_minimum numeric, p_include_offers boolean,
  p_starts timestamptz, p_ends timestamptz, p_max_uses integer, p_per_customer integer
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_code text := upper(regexp_replace(coalesce(p_code, ''), '\s', '', 'g'));
begin
  perform public.require_order_staff(array['admin']);
  if p_ends <= now() then
    raise exception 'INVALID_COUPON' using errcode = '22023';
  end if;
  -- Uno que ya venció deja libre su código.
  update public.coupons set is_active = false where code = new_code and is_active and ends_at <= now();
  if exists (select 1 from public.coupons where code = new_code and is_active) then
    raise exception 'COUPON_EXISTS' using errcode = '22023';
  end if;
  insert into public.coupons (code, kind, value, minimum, include_offers, starts_at, ends_at, max_uses, per_customer)
  values (new_code, p_kind, round(p_value, 2), round(coalesce(p_minimum, 0), 2), coalesce(p_include_offers, false),
    coalesce(p_starts, now()), p_ends, p_max_uses, p_per_customer);
exception when check_violation or not_null_violation then
  raise exception 'INVALID_COUPON' using errcode = '22023';
end;
$$;
revoke all on function public.admin_add_coupon(text, text, numeric, numeric, boolean, timestamptz, timestamptz, integer, integer) from public, anon;
grant execute on function public.admin_add_coupon(text, text, numeric, numeric, boolean, timestamptz, timestamptz, integer, integer) to authenticated;

create or replace function public.admin_end_coupon(p_coupon uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin']);
  update public.coupons set is_active = false where id = p_coupon;
end;
$$;
revoke all on function public.admin_end_coupon(uuid) from public, anon;
grant execute on function public.admin_end_coupon(uuid) to authenticated;

-- Reporte: también lo que rebajaron los cupones y los puntos --------------------
create or replace function public.sales_report(p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  since timestamptz := p_from::timestamp at time zone 'America/Santo_Domingo';
  until timestamptz := (p_to + 1)::timestamp at time zone 'America/Santo_Domingo';
begin
  perform public.require_order_staff(array['admin']);
  if p_from is null or p_to is null or p_from > p_to then
    raise exception 'INVALID_DATES' using errcode = '22023';
  end if;
  return (
    with invoices as (
      select placed.*, coalesce(placed.collected_at, placed.resolved_at) as sold_at
      from public.customer_orders placed
      where placed.status in ('received', 'delivered') and placed.invoice_number is not null
    ),
    lines as (
      select invoice.id as order_id, item.variant_id, variant.product_id, invoice.sold_at, item.quantity, item.on_offer,
        invoice.discount, invoice.discount_override, invoice.coupon_discount + invoice.points_used as benefits, cost.unit_cost,
        item.quantity * item.unit_price - coalesce((
          select sum((entry ->> 'amount')::numeric) from jsonb_array_elements(invoice.promotions) entry
          where (entry ->> 'product_id')::uuid = variant.product_id
        ), 0) * item.quantity / sum(item.quantity) over (partition by invoice.id, variant.product_id) as amount
      from invoices invoice
      join public.customer_order_items item on item.order_id = invoice.id
      join public.inventory_variants variant on variant.id = item.variant_id
      left join public.order_item_costs cost on cost.order_id = item.order_id and cost.variant_id = item.variant_id
    ),
    -- El 5% automático sale solo de lo que no está en oferta; el descuento a mano, de todo.
    discounted as (
      select order_id, variant_id, product_id, sold_at, quantity, unit_cost, benefits, amount - case
        when discount = 0 or (discount_override is null and on_offer) then 0
        else discount * amount / nullif(sum(case when discount_override is null and on_offer then 0 else amount end) over (partition by order_id), 0)
      end as amount
      from lines
    ),
    -- El cupón y los puntos rebajan el pedido entero: se reparten entre sus artículos.
    sold as (
      select order_id, variant_id, product_id, sold_at, quantity, unit_cost,
        amount - case when benefits = 0 then 0 else coalesce(benefits * amount / nullif(sum(amount) over (partition by order_id), 0), 0) end as amount
      from discounted
    ),
    moves as (
      select product_id, sold_at as moment, quantity as units, amount, quantity * unit_cost as cost,
        case when unit_cost is null then quantity else 0 end as without_cost, 0 as returned
      from sold
      union all
      select sold.product_id, coalesce(asked.collected_at, asked.received_at), -item.collected, -sold.amount * item.collected / sold.quantity,
        case when asked.restocked is false then 0 else -item.collected * sold.unit_cost end,
        case when sold.unit_cost is null then -item.collected else 0 end, item.collected
      from public.order_returns asked
      join public.order_return_items item on item.return_id = asked.id and item.collected > 0
      join sold on sold.order_id = asked.order_id and sold.variant_id = item.variant_id
      where asked.status in ('collected', 'received')
    ),
    -- Sin costo conocido no hay ganancia que calcular: se cuenta la venta y se avisa.
    period as (
      select *, (moment at time zone 'America/Santo_Domingo')::date as day,
        case when cost is null then 0 else amount - cost end as profit
      from moves where moment >= since and moment < until
    )
    select jsonb_build_object(
      'invoices', (select count(*) from invoices where sold_at >= since and sold_at < until),
      'shipping', (select coalesce(sum(shipping_cost), 0) from invoices where sold_at >= since and sold_at < until),
      'coupons', (select coalesce(sum(coupon_discount), 0) from invoices where sold_at >= since and sold_at < until),
      'points', (select coalesce(sum(points_used), 0) from invoices where sold_at >= since and sold_at < until),
      'units', coalesce((select sum(units) from period), 0),
      'returned', coalesce((select sum(returned) from period), 0),
      'amount', coalesce((select round(sum(amount), 2) from period), 0),
      'cost', coalesce((select round(sum(cost), 2) from period), 0),
      'profit', coalesce((select round(sum(profit), 2) from period), 0),
      'without_cost', coalesce((select sum(without_cost) from period), 0),
      -- Lo vendido que todavía va en camino: no entra en el reporte hasta que se entrega.
      'pending', (
        select jsonb_build_object('orders', count(*), 'amount', coalesce(sum(total - shipping_cost), 0))
        from public.customer_orders where status in ('confirmed', 'collecting', 'preparing', 'packed', 'shipped')
      ),
      'days', (
        select coalesce(jsonb_agg(jsonb_build_object('day', day, 'amount', amount, 'cost', cost, 'profit', profit) order by day), '[]'::jsonb)
        from (
          select day, round(sum(amount), 2) as amount, coalesce(round(sum(cost), 2), 0) as cost, round(sum(profit), 2) as profit
          from period group by day
        ) daily
      ),
      'products', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'id', id, 'name', name, 'category', category, 'units', units, 'returned', returned,
          'amount', amount, 'cost', cost, 'profit', profit, 'without_cost', without_cost
        ) order by profit desc, name), '[]'::jsonb)
        from (
          select product.id, product.name, product.category, sum(units) as units, sum(returned) as returned, round(sum(amount), 2) as amount,
            coalesce(round(sum(cost), 2), 0) as cost, round(sum(profit), 2) as profit, sum(without_cost) as without_cost
          from period join public.inventory_products product on product.id = period.product_id
          group by product.id
        ) totals
      )
    )
  );
end;
$$;

-- Clientes con 15 días sin comprar --------------------------------------------
-- Pocos al día: por la conexión con código QR, muchos mensajes de golpe pueden bloquear el número.
create table if not exists public.inactive_settings (
  id boolean primary key default true check (id),
  is_on boolean not null default false,
  per_day integer not null default 10 check (per_day between 1 and 50)
);
insert into public.inactive_settings (id) values (true) on conflict do nothing;
alter table public.inactive_settings enable row level security;
revoke all on public.inactive_settings from anon, authenticated;

-- Compraron, llevan 15 días sin movimientos, no tienen nada abierto y no se les ha escrito desde entonces.
create or replace function public.inactive_customers()
returns table (id uuid, last_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select customer.id, movement.at
  from public.customers customer
  join lateral (
    select max(greatest(placed.created_at, placed.saved_at, placed.confirmed_at, placed.collected_at, placed.resolved_at)) as at,
      bool_or(placed.status in ('received', 'delivered')) as has_bought,
      bool_or(placed.status in ('reserved', 'payment_review', 'payment_rejected', 'confirmed', 'collecting', 'preparing', 'packed', 'shipped')) as is_open
    from public.customer_orders placed where placed.customer_id = customer.id
  ) movement on movement.has_bought and not movement.is_open
  where customer.is_active and movement.at <= now() - interval '15 days';
$$;
revoke all on function public.inactive_customers() from public, anon, authenticated;

create or replace function public.claim_inactive_customers(p_channel text)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  with idle as (
    select customer.id
    from public.inactive_customers() quiet
    join public.customers customer on customer.id = quiet.id
    -- Un solo mensaje por cliente, por WhatsApp o por correo; otro solo si vuelve a comprar.
    where coalesce(customer.inactivity_whatsapp_at < quiet.last_at, true) and coalesce(customer.inactivity_email_at < quiet.last_at, true)
      and case p_channel
        when 'email' then customer.profile_id is not null
        when 'whatsapp' then customer.phone is not null and (select is_on from public.inactive_settings)
        else false end
    order by quiet.last_at desc
    limit case when p_channel = 'whatsapp' then greatest((select per_day from public.inactive_settings) - (
      select count(*) from public.customers
      where inactivity_whatsapp_at >= date_trunc('day', now() at time zone 'America/Santo_Domingo') at time zone 'America/Santo_Domingo'
    ), 0) else 100 end
  ),
  claimed as (
    update public.customers customer set
      inactivity_email_at = case when p_channel = 'email' then now() else customer.inactivity_email_at end,
      inactivity_whatsapp_at = case when p_channel = 'whatsapp' then now() else customer.inactivity_whatsapp_at end
    from idle where idle.id = customer.id
    returning customer.id, customer.first_name, customer.phone, customer.profile_id
  )
  select coalesce(jsonb_agg(to_jsonb(claimed)), '[]'::jsonb) from claimed;
$$;
revoke all on function public.claim_inactive_customers(text) from public, anon, authenticated;
grant execute on function public.claim_inactive_customers(text) to service_role;

create or replace function public.inactive_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin']);
  return (
    select jsonb_build_object('is_on', settings.is_on, 'per_day', settings.per_day,
      'waiting', (
        select count(*) from public.inactive_customers() quiet join public.customers customer on customer.id = quiet.id
        where customer.phone is not null and coalesce(customer.inactivity_whatsapp_at < quiet.last_at, true) and coalesce(customer.inactivity_email_at < quiet.last_at, true)
      ),
      'sent', (
        select coalesce(jsonb_agg(to_jsonb(written) order by written.sent_at desc), '[]'::jsonb) from (
          select customer.id, concat_ws(' ', customer.first_name, customer.last_name) as name, customer.phone, customer.inactivity_whatsapp_at as sent_at,
            exists (select 1 from public.customer_orders placed where placed.customer_id = customer.id and placed.created_at > customer.inactivity_whatsapp_at) as came_back
          from public.customers customer where customer.inactivity_whatsapp_at is not null
          order by customer.inactivity_whatsapp_at desc limit 30
        ) written
      ))
    from public.inactive_settings settings
  );
end;
$$;
revoke all on function public.inactive_status() from public, anon;
grant execute on function public.inactive_status() to authenticated;

create or replace function public.set_inactive_messages(p_on boolean, p_per_day integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin']);
  if p_on is null or p_per_day is null or p_per_day not between 1 and 50 then
    raise exception 'INVALID_SETTINGS' using errcode = '22023';
  end if;
  update public.inactive_settings set is_on = p_on, per_day = p_per_day where id;
end;
$$;
revoke all on function public.set_inactive_messages(boolean, integer) from public, anon;
grant execute on function public.set_inactive_messages(boolean, integer) to authenticated;

-- Entregas: cuánto dio el cliente y volver a mandar la factura --------------------
-- "cash_collected" sigue siendo lo que se cobró y va al cuadre; "cash_given", lo que dio antes de su devuelta.
alter table public.customer_orders add column if not exists cash_given numeric(12, 2) check (cash_given >= 0);
drop function if exists public.deliver_order(uuid, text, text, jsonb);
create or replace function public.deliver_order(p_order uuid, p_photo text default null, p_signature text default null, p_returns jsonb default null, p_given numeric default null)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  cash numeric;
  prepaid boolean;
  by_transfer numeric;
  invoice bigint;
begin
  perform public.require_order_staff(array['delivery']);
  select greatest(total - paid, 0), paid > 0 into cash, prepaid from public.customer_orders
  where id = p_order and assigned_to = (select auth.uid()) and status = 'packed' for update;
  if not found then
    raise exception 'WRONG_STATUS' using errcode = '22023';
  end if;
  if exists (select 1 from public.customer_order_payments where order_id = p_order and status = 'submitted') then
    raise exception 'TRANSFER_IN_REVIEW' using errcode = '22023';
  end if;
  -- El cliente puede dar de más y se le devuelve, pero nunca menos de lo que debe.
  if round(p_given, 2) < cash then
    raise exception 'CASH_SHORT' using errcode = '22023', detail = cash::text;
  end if;
  if prepaid then
    perform public.check_proof(p_photo);
    perform public.check_proof(p_signature);
    if p_photo = p_signature then
      raise exception 'PHOTO_REQUIRED' using errcode = '22023';
    end if;
  end if;
  perform public.collect_returns(p_order, p_returns);
  -- Los abonos de antes van aparte de lo que se pagó al recibir.
  select coalesce(sum(deposit.amount), 0) into by_transfer
  from public.customer_order_deposits deposit
  join public.customer_order_payments payment on payment.id = deposit.payment_id
  where deposit.order_id = p_order and deposit.removed_at is null and payment.created_by = (select auth.uid());
  update public.customer_orders
  set status = 'received', resolved_by = (select auth.uid()), collected_at = now(), cash_collected = cash, cash_given = round(p_given, 2),
      delivery_photo = p_photo, delivery_signature = p_signature,
      transfer_amount = by_transfer,
      payment_method = case when by_transfer = 0 then 'cash' when cash = 0 then 'transfer' else 'mixed' end
  where id = p_order
  returning invoice_number into invoice;
  return invoice;
end;
$$;
revoke all on function public.deliver_order(uuid, text, text, jsonb, numeric) from public, anon;
grant execute on function public.deliver_order(uuid, text, text, jsonb, numeric) to authenticated;

-- Lo que entregó hoy.
create or replace function public.my_delivered_today()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['delivery']);
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', placed.id, 'number', placed.number, 'invoice_number', placed.invoice_number, 'total', placed.total,
      'cash_collected', placed.cash_collected, 'cash_given', placed.cash_given, 'collected_at', placed.collected_at,
      'customer', concat_ws(' ', customer.first_name, customer.last_name), 'phone', customer.phone
    ) order by placed.collected_at desc), '[]'::jsonb)
    from public.customer_orders placed
    join public.customers customer on customer.id = placed.customer_id
    where placed.resolved_by = (select auth.uid()) and placed.status in ('received', 'delivered')
      and placed.collected_at >= date_trunc('day', now() at time zone 'America/Santo_Domingo') at time zone 'America/Santo_Domingo'
  );
end;
$$;
revoke all on function public.my_delivered_today() from public, anon;
grant execute on function public.my_delivered_today() to authenticated;

-- A quién se le manda la factura: el delivery solo la de los pedidos que lleva o que entregó.
create or replace function public.invoice_recipient(p_order uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['delivery', 'seller', 'admin']);
  return (
    select jsonb_build_object('token', placed.public_token, 'name', customer.first_name, 'phone', customer.phone)
    from public.customer_orders placed
    join public.customers customer on customer.id = placed.customer_id
    where placed.id = p_order and placed.status in ('confirmed', 'collecting', 'preparing', 'packed', 'shipped', 'received', 'delivered')
      and ((select public.has_staff_role(array['admin', 'seller'])) or (select auth.uid()) in (placed.assigned_to, placed.resolved_by))
  );
end;
$$;
revoke all on function public.invoice_recipient(uuid) from public, anon;
grant execute on function public.invoice_recipient(uuid) to authenticated;

commit;
select 'LISTO: puntos, cupones, reporte, clientes inactivos y entregas' as resultado;
