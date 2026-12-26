-- Recorrido de los pedidos: apartado (carrito, 9 días), confirmado, recolectando,
-- preparando, empacado, envío, facturado, anulado o cancelado. Códigos de barra para comprobar la mercancía.
-- Entrega por delivery o por agencia; los pagos de agencia los confirma administración.
begin;

create extension if not exists pg_cron;

-- Códigos de barra ------------------------------------------------------------
-- Cada color, diseño o talla tiene el suyo. Los que empiezan por 20 son internos (EAN-13).
create sequence public.inventory_barcode_seq;
revoke all on sequence public.inventory_barcode_seq from public, anon, authenticated;

-- Le pone a 12 dígitos el dígito de control.
create function public.ean13(p_digits text)
returns text
language sql
immutable
set search_path = ''
as $$
  select p_digits || ((10 - (
    select sum(substr(p_digits, place, 1)::integer * case when place % 2 = 0 then 3 else 1 end)
    from generate_series(1, 12) place
  ) % 10) % 10);
$$;
revoke all on function public.ean13(text) from public, anon, authenticated;

create function public.new_barcode()
returns text
language sql
volatile
security definer
set search_path = ''
as $$
  select public.ean13('20' || lpad(nextval('public.inventory_barcode_seq')::text, 10, '0'));
$$;
revoke all on function public.new_barcode() from public, anon, authenticated;

alter table public.inventory_variants
  add column barcode text not null unique default public.new_barcode()
  check (barcode ~ '^[0-9A-Za-z-]{4,32}$');

create function public.admin_set_barcode(p_variant uuid, p_barcode text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  update public.inventory_variants set barcode = trim(p_barcode) where id = p_variant;
  if not found then
    raise exception 'UNKNOWN_VARIANT' using errcode = '22023';
  end if;
end;
$$;
revoke all on function public.admin_set_barcode(uuid, text) from public, anon;
grant execute on function public.admin_set_barcode(uuid, text) to authenticated;

-- El personal ve los productos, para reconocerlos por la foto, aunque no salgan en la web. Los costos no.
create policy "Staff reads products" on public.inventory_products for select to authenticated
  using ((select public.has_staff_role(array['seller', 'packer', 'delivery'])));
create policy "Staff reads variants" on public.inventory_variants for select to authenticated
  using ((select public.has_staff_role(array['seller', 'packer', 'delivery'])));
create policy "Staff reads variant images" on public.inventory_variant_images for select to authenticated
  using ((select public.has_staff_role(array['seller', 'packer', 'delivery'])));

-- Estados ---------------------------------------------------------------------
create or replace function public.prepare_customer_order()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  incomplete boolean;
begin
  if tg_op = 'INSERT' then
    select needs_data into incomplete
    from public.customers where id = new.customer_id and is_active for update;
    if not found then
      raise exception 'CUSTOMER_CODE_CANCELLED' using errcode = '23514';
    end if;
    if incomplete then
      raise exception 'CUSTOMER_DATA_INCOMPLETE' using errcode = '23514';
    end if;
  end if;
  -- Solo los entregados (received), los facturados (delivered) y los cancelados
  -- cuentan para el código del cliente; un apartado vencido o un pedido anulado, no.
  if tg_op = 'UPDATE' then
    if new.status = old.status or (old.status = 'received' and new.status = 'delivered') then
      return new;
    end if;
  end if;
  -- Cada pedido entregado o facturado lleva su propio número de factura.
  if new.status in ('received', 'delivered') and new.invoice_number is null then
    new.invoice_number := nextval('public.invoice_seq');
  end if;
  new.resolved_at := case when new.status in ('received', 'delivered', 'cancelled') then clock_timestamp() end;
  return new;
end;
$$;

create or replace function public.set_price_type_after_first_purchase()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status in ('received', 'delivered') and new.units is not null then
    update public.customers
    set price_type = case when new.units - new.gift_units >= 6 then 'wholesale' else 'retail' end
    where id = new.customer_id and price_type is null;
  end if;
  return null;
end;
$$;

create sequence public.invoice_seq;
alter table public.customer_orders add column invoice_number bigint unique;
drop function public.place_web_order(uuid, jsonb, numeric, text, jsonb);
alter table public.customer_orders drop constraint customer_orders_status_check;
update public.customer_orders set status = 'confirmed' where status = 'pending';
alter table public.customer_orders
  alter column status set default 'reserved',
  add constraint customer_orders_status_check check (status in (
    'reserved', 'payment_review', 'payment_rejected', 'confirmed', 'collecting', 'preparing',
    'packed', 'shipped', 'received', 'delivered', 'voided', 'cancelled', 'expired'
  )),
  drop column request_id,
  add column source text not null default 'web' check (source in ('web', 'store')),
  add column seller_id uuid references public.profiles(id) on delete set null,
  add column seller_name text,
  add column confirmed_at timestamptz,
  -- Hasta que se guarda, un apartado de la tienda está "En proceso".
  add column saved_at timestamptz,
  -- Va en los enlaces que recibe el cliente: no se puede adivinar.
  add column public_token uuid not null default gen_random_uuid() unique,
  -- Fecha aproximada de entrega, según el calendario de su ruta.
  add column delivery_date date,
  add column packages integer check (packages between 1 and 200),
  add column fragile_sheets integer not null default 0 check (fragile_sheets between 0 and 200),
  add column shipping_info text check (length(shipping_info) <= 200),
  add column reminded_at timestamptz,
  add column delivery_method text not null default 'delivery' check (delivery_method in ('delivery', 'agency')),
  add column payment_method text not null default 'cash' check (payment_method in ('cash', 'transfer', 'mixed')),
  add column transfer_amount numeric(12, 2) not null default 0 check (transfer_amount >= 0),
  add column payment_reason text check (length(payment_reason) <= 300),
  add column payment_due_at timestamptz;
update public.customer_orders set confirmed_at = created_at where status = 'confirmed';
-- Un solo apartado por cliente: lo que agreguen él o la tienda va al mismo.
create unique index customer_orders_open_cart_idx
  on public.customer_orders (customer_id) where status = 'reserved';
alter table public.customer_order_items
  add column scanned integer not null default 0 check (scanned between 0 and quantity);

-- Pagos por transferencia -----------------------------------------------------
create table public.bank_accounts (
  id uuid primary key default gen_random_uuid(),
  bank text not null check (length(trim(bank)) between 2 and 80),
  kind text not null check (kind in ('Ahorros', 'Corriente')),
  number text not null unique check (number ~ '^[0-9-]{5,30}$'),
  holder text not null check (length(trim(holder)) between 2 and 120),
  document text check (length(document) <= 30),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.bank_accounts enable row level security;
revoke all on public.bank_accounts from anon, authenticated;
grant select, insert, update on public.bank_accounts to authenticated;
create policy "Customers read active accounts" on public.bank_accounts for select to authenticated
  using (is_active or (select public.has_admin_role()));
create policy "Admins add accounts" on public.bank_accounts for insert to authenticated
  with check ((select public.has_admin_role()));
create policy "Admins change accounts" on public.bank_accounts for update to authenticated
  using ((select public.has_admin_role())) with check ((select public.has_admin_role()));

-- La misma referencia aunque se escriba con espacios, guiones o ceros delante.
create function public.voucher_reference_key(p_reference text)
returns text
language sql
immutable
set search_path = ''
as $$
  -- "REF-00123", "00123" y "123" son la misma referencia.
  select nullif(regexp_replace(regexp_replace(upper(p_reference), '[^A-Z0-9]', '', 'g'), '^[A-Z0]*(?=[0-9]*[1-9])', ''), '');
$$;

-- Cada comprobante enviado, con lo que decidió administración.
create table public.customer_order_payments (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.customer_orders(id) on delete cascade,
  amount numeric(12, 2) not null check (amount > 0),
  voucher_path text not null unique,
  status text not null default 'submitted' check (status in ('submitted', 'approved', 'rejected')),
  reason text,
  -- Lo que leyó la inteligencia artificial y la referencia que comprobó administración.
  reading jsonb,
  reference text check (length(reference) <= 80),
  reference_key text generated always as (public.voucher_reference_key(reference)) stored,
  image_hash text,
  -- Lo que depositó de más y quedó como saldo a favor del cliente.
  credited numeric(12, 2) not null default 0 check (credited >= 0),
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  reviewed_by uuid references public.profiles(id) on delete set null
);
create index customer_order_payments_order_idx on public.customer_order_payments (order_id);
create unique index customer_order_payments_pending_idx on public.customer_order_payments (order_id) where status = 'submitted';
-- Un mismo depósito no se confirma dos veces: ni su referencia ni su foto.
create unique index voucher_reference_once on public.customer_order_payments (reference_key) where status = 'approved';
create unique index voucher_image_once on public.customer_order_payments (image_hash) where status = 'approved';
alter table public.customer_order_payments enable row level security;
revoke all on public.customer_order_payments from anon, authenticated;
grant select on public.customer_order_payments to authenticated;
create policy "Admins read payments" on public.customer_order_payments for select to authenticated
  using ((select public.has_admin_role()));

-- Fotos privadas: cada cuenta sube a su carpeta; las ven esa cuenta y administración.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('payment-vouchers', 'payment-vouchers', false, 3145728, array['image/jpeg']);
create policy "Accounts upload their vouchers" on storage.objects for insert to authenticated
  with check (bucket_id = 'payment-vouchers' and split_part(name, '/', 1) = (select auth.uid())::text);
create policy "Owner and admins read vouchers" on storage.objects for select to authenticated
  using (bucket_id = 'payment-vouchers'
    and (split_part(name, '/', 1) = (select auth.uid())::text or (select public.has_admin_role())));

-- Funciones internas ----------------------------------------------------------
-- Un comprobante vale una sola vez y debe haberlo subido quien lo envía.
create function public.check_voucher(p_voucher text)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_voucher is null or split_part(p_voucher, '/', 1) <> (select auth.uid())::text
    or not exists (select 1 from storage.objects where bucket_id = 'payment-vouchers' and name = p_voucher)
    or exists (select 1 from public.customer_order_payments where voucher_path = p_voucher)
  then
    raise exception 'VOUCHER_REQUIRED' using errcode = '22023';
  end if;
end;
$$;
revoke all on function public.check_voucher(text) from public, anon, authenticated;

-- Guarda un comprobante y deja el pedido en revisión.
create function public.add_payment(p_order uuid, p_voucher text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.check_voucher(p_voucher);
  insert into public.customer_order_payments (order_id, amount, voucher_path, created_by)
  select id, transfer_amount, p_voucher, (select auth.uid()) from public.customer_orders where id = p_order;
  update public.customer_orders
  set status = 'payment_review', payment_reason = null, payment_due_at = null
  where id = p_order;
end;
$$;
revoke all on function public.add_payment(uuid, text) from public, anon, authenticated;

-- Costo de envío y ofertas -----------------------------------------------------
-- Igual que las rutas: manda el municipio, luego la provincia y luego la tarifa general
-- (provincia vacía). "sector" es el municipio o zona de la lista.
create table public.delivery_rates (
  province text not null default '',
  sector text not null default '',
  amount numeric(12, 2) not null check (amount >= 0),
  check (province <> '' or sector = '')
);
create unique index delivery_rates_place_key
  on public.delivery_rates (public.normalize_place(province), public.normalize_place(sector));
alter table public.delivery_rates enable row level security;
revoke all on public.delivery_rates from anon, authenticated;
grant select on public.delivery_rates to authenticated;
create policy "Accounts read delivery rates" on public.delivery_rates for select to authenticated using (true);

create function public.delivery_rate(p_province text, p_municipality text)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select amount from public.delivery_rates
  where province = '' or (
    public.normalize_place(province) = public.normalize_place(p_province)
    and public.normalize_place(sector) in ('', public.normalize_place(p_municipality))
  )
  order by province = '', sector = ''
  limit 1;
$$;
revoke all on function public.delivery_rate(text, text) from public, anon, authenticated;

-- p_amount vacío quita la tarifa de ese lugar.
create function public.admin_set_delivery_rate(p_province text, p_sector text, p_amount numeric)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  delete from public.delivery_rates
  where public.normalize_place(province) = public.normalize_place(coalesce(p_province, ''))
    and public.normalize_place(sector) = public.normalize_place(coalesce(p_sector, ''));
  if p_amount is not null then
    insert into public.delivery_rates (province, sector, amount)
    values (trim(coalesce(p_province, '')), trim(coalesce(p_sector, '')), round(p_amount, 2));
  end if;
end;
$$;
revoke all on function public.admin_set_delivery_rate(text, text, numeric) from public, anon;
grant execute on function public.admin_set_delivery_rate(text, text, numeric) to authenticated;

-- Con precio de oferta, el producto está en oferta entre sus dos fechas; vacías, sin límite.
-- "clearance" es liquidación: hasta agotar existencias.
alter table public.inventory_products
  add column offer_price numeric(12, 2) check (offer_price > 0),
  add column offer_kind text not null default 'offer' check (offer_kind in ('offer', 'clearance')),
  add column offer_starts_at timestamptz,
  add column offer_ends_at timestamptz,
  add constraint inventory_products_offer_dates_check check (offer_ends_at > offer_starts_at);

create function public.current_offer(p_price numeric, p_starts timestamptz, p_ends timestamptz, p_moment timestamptz)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select case when p_moment >= coalesce(p_starts, '-infinity') and p_moment < coalesce(p_ends, 'infinity') then p_price end;
$$;
revoke all on function public.current_offer(numeric, timestamptz, timestamptz, timestamptz) from public, anon, authenticated;

-- p_price vacío quita la oferta.
create function public.admin_set_product_offer(
  p_product uuid, p_price numeric, p_kind text default 'offer', p_starts timestamptz default null, p_ends timestamptz default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  update public.inventory_products
  set offer_price = round(p_price, 2), offer_kind = case when p_price is null then 'offer' else p_kind end,
      offer_starts_at = case when p_price is not null then p_starts end,
      offer_ends_at = case when p_price is not null then p_ends end
  where id = p_product and (p_price is null or round(p_price, 2) < retail_price);
  if not found or p_ends <= now() then
    raise exception 'INVALID_OFFER' using errcode = '22023';
  end if;
end;
$$;
revoke all on function public.admin_set_product_offer(uuid, numeric, text, timestamptz, timestamptz) from public, anon;
grant execute on function public.admin_set_product_offer(uuid, numeric, text, timestamptz, timestamptz) to authenticated;

-- Combos: por cada "buy_quantity" unidades de los productos elegidos, "gift_quantity" unidades de
-- otro producto (o del mismo) gratis o a "gift_price". No se borran: al terminar queda su fecha.
create table public.promotions (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 3 and 120),
  buy_quantity integer not null check (buy_quantity between 1 and 100),
  gift_product_id uuid not null references public.inventory_products(id) on delete cascade,
  gift_quantity integer not null check (gift_quantity between 1 and 20),
  gift_price numeric(12, 2) not null default 0 check (gift_price >= 0),
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  created_by uuid references public.profiles(id) on delete set null
);
create table public.promotion_products (
  promotion_id uuid not null references public.promotions(id) on delete cascade,
  product_id uuid not null references public.inventory_products(id) on delete cascade,
  primary key (promotion_id, product_id)
);
alter table public.promotions enable row level security;
alter table public.promotion_products enable row level security;
revoke all on public.promotions, public.promotion_products from anon, authenticated;
grant select on public.promotions, public.promotion_products to authenticated;
create policy "Admins read promotions" on public.promotions for select to authenticated
  using ((select public.has_admin_role()));
create policy "Admins read promotion products" on public.promotion_products for select to authenticated
  using ((select public.has_admin_role()));

create function public.admin_add_promotion(
  p_name text, p_products uuid[], p_buy integer, p_gift uuid, p_gift_quantity integer, p_gift_price numeric, p_starts timestamptz, p_ends timestamptz
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_promotion uuid;
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  if coalesce(cardinality(p_products), 0) = 0 or p_ends <= greatest(now(), p_starts) or exists (
    select 1 from public.inventory_products where id = p_gift and (retail_price is null or retail_price <= p_gift_price)
  ) then
    raise exception 'INVALID_OFFER' using errcode = '22023';
  end if;
  insert into public.promotions (name, buy_quantity, gift_product_id, gift_quantity, gift_price, starts_at, ends_at, created_by)
  values (trim(p_name), p_buy, p_gift, p_gift_quantity, round(coalesce(p_gift_price, 0), 2), coalesce(p_starts, now()), p_ends, (select auth.uid()))
  returning id into new_promotion;
  insert into public.promotion_products (promotion_id, product_id) select distinct new_promotion, unnest(p_products);
  return new_promotion;
end;
$$;
revoke all on function public.admin_add_promotion(text, uuid[], integer, uuid, integer, numeric, timestamptz, timestamptz) from public, anon;
grant execute on function public.admin_add_promotion(text, uuid[], integer, uuid, integer, numeric, timestamptz, timestamptz) to authenticated;

create function public.admin_end_promotion(p_promotion uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  delete from public.promotions where id = p_promotion and starts_at > now();
  update public.promotions set ends_at = now() where id = p_promotion and (ends_at is null or ends_at > now());
end;
$$;
revoke all on function public.admin_end_promotion(uuid) from public, anon;
grant execute on function public.admin_end_promotion(uuid) to authenticated;

-- Los combos de hoy, para anunciarlos. La web solo ve los de productos publicados.
create function public.current_promotions()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', promotion.id, 'name', promotion.name, 'buy_quantity', promotion.buy_quantity,
    'products', (select jsonb_agg(product_id) from public.promotion_products where promotion_id = promotion.id),
    'gift_product_id', gift.id, 'gift', gift.name, 'gift_quantity', promotion.gift_quantity, 'gift_price', promotion.gift_price,
    'ends_at', promotion.ends_at
  ) order by promotion.created_at), '[]'::jsonb)
  from public.promotions promotion
  join public.inventory_products gift on gift.id = promotion.gift_product_id
  where promotion.starts_at <= now() and (promotion.ends_at is null or promotion.ends_at > now())
    and (gift.is_listed or (select public.has_staff_role(array['admin', 'seller'])));
$$;
revoke all on function public.current_promotions() from public;
grant execute on function public.current_promotions() to anon, authenticated;

-- "override": lo que puso administración a mano; vacío es automático.
alter table public.customer_orders
  add column shipping_cost numeric(12, 2) not null default 0 check (shipping_cost >= 0),
  add column shipping_override numeric(12, 2) check (shipping_override >= 0),
  add column discount numeric(12, 2) not null default 0 check (discount >= 0),
  add column discount_override numeric(12, 2) check (discount_override >= 0),
  -- Suma de los abonos. Con un abono, el pedido nunca se elimina solo.
  add column paid numeric(12, 2) not null default 0 check (paid >= 0),
  -- La parte de "paid" que salió de su saldo a favor: si el pedido se cierra, vuelve sola.
  add column credit_applied numeric(12, 2) not null default 0 check (credit_applied >= 0),
  -- Lo que se le rebaja por los combos: [{"id", "name", "product_id", "units", "missing", "amount"}].
  -- "missing" son las unidades de regalo que se ganó y todavía no están en el pedido.
  add column promotions jsonb not null default '[]'::jsonb,
  add column promo_discount numeric(12, 2) not null default 0 check (promo_discount >= 0),
  add column gift_units integer not null default 0 check (gift_units >= 0);
alter table public.customer_order_items add column on_offer boolean not null default false;

-- Pone los precios que le tocan al cliente y suma el pedido. Con RD$10,000 o más en
-- productos que no están en oferta: 5% de descuento sobre ellos y envío gratis.
-- La pantalla aplica las mismas reglas en "lib/charges.ts". Las ofertas y los combos de un pedido
-- confirmado son los que había al confirmarlo. Los regalos no cuentan para el precio al por mayor.
create function public.price_order(p_order uuid)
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
  update public.customer_orders set total = subtotal - discount + shipping_cost where id = p_order;
end;
$$;

-- Cierra un pedido sin entregar y devuelve sus unidades.
create function public.release_order(p_order uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1 from public.inventory_variants
  where id in (select variant_id from public.customer_order_items where order_id = p_order)
  order by id for update;
  update public.inventory_variants variant
  set stock = variant.stock + item.quantity
  from public.customer_order_items item
  where item.order_id = p_order and item.variant_id = variant.id;
  update public.customer_orders set status = p_status where id = p_order;
end;
$$;

-- El personal indica el cliente; en la web es siempre el de la cuenta abierta.
create function public.cart_customer(p_customer uuid)
returns public.customers
language plpgsql
security definer
set search_path = ''
as $$
declare
  buyer public.customers;
begin
  if p_customer is not null and not (select public.has_staff_role(array['admin', 'seller'])) then
    raise exception 'STAFF_REQUIRED' using errcode = '42501';
  end if;
  select * into buyer from public.customers
  where case when p_customer is not null then id = p_customer else profile_id = (select auth.uid()) end
  for update;
  if buyer.id is null then
    raise exception 'CUSTOMER_REQUIRED' using errcode = '42501';
  end if;
  return buyer;
end;
$$;

-- El personal sigue un apartado que empezó el cliente en la web: pasa a ser de la tienda.
create function public.take_cart(p_order uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.customer_orders
  set source = 'store', saved_at = coalesce(saved_at, now()), seller_id = (select auth.uid()),
      seller_name = (select full_name from public.profiles where id = (select auth.uid()))
  where id = p_order and source = 'web';
$$;
revoke all on function public.take_cart(uuid) from public, anon, authenticated;

-- Saldo a favor del cliente ----------------------------------------------------
-- Cada movimiento: lo que depositó de más entra; lo que se aplica a un pedido sale.
create table public.customer_credits (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers(id),
  amount numeric(12, 2) not null check (amount <> 0),
  kind text not null check (kind in ('excess', 'applied', 'returned', 'removed', 'adjusted')),
  order_id uuid references public.customer_orders(id) on delete set null,
  deposit_id uuid,
  note text check (length(note) <= 300),
  created_at timestamptz not null default clock_timestamp(),
  created_by uuid references public.profiles(id) on delete set null,
  created_by_name text
);
create index customer_credits_customer_idx on public.customer_credits (customer_id);
alter table public.customer_credits enable row level security;
revoke all on public.customer_credits from anon, authenticated;

create function public.credit_balance(p_customer uuid)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(amount), 0) from public.customer_credits where customer_id = p_customer;
$$;
revoke all on function public.credit_balance(uuid) from public, anon, authenticated;

-- El saldo nunca queda por debajo de cero.
create function public.add_credit(p_customer uuid, p_amount numeric, p_kind text, p_order uuid, p_deposit uuid default null, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1 from public.customers where id = p_customer for update;
  if public.credit_balance(p_customer) + p_amount < 0 then
    raise exception 'CREDIT_SPENT' using errcode = '22023';
  end if;
  insert into public.customer_credits (customer_id, amount, kind, order_id, deposit_id, note, created_by, created_by_name)
  values (p_customer, round(p_amount, 2), p_kind, p_order, p_deposit, nullif(trim(p_note), ''),
    (select auth.uid()), (select full_name from public.profiles where id = (select auth.uid())));
end;
$$;
revoke all on function public.add_credit(uuid, numeric, text, uuid, uuid, text) from public, anon, authenticated;

-- Al confirmar un pedido se descuenta solo el saldo a favor, hasta lo que deba. Devuelve cuánto.
create function public.apply_credit(p_order uuid)
returns numeric
language plpgsql
security definer
set search_path = ''
as $$
declare
  placed public.customer_orders;
  used numeric;
  new_deposit uuid;
begin
  select * into placed from public.customer_orders where id = p_order for update;
  used := least(public.credit_balance(placed.customer_id), placed.total - placed.paid);
  if used <= 0 then
    return 0;
  end if;
  insert into public.customer_order_deposits (order_id, amount, method, created_by_name)
  values (p_order, used, 'credit', 'Automático') returning id into new_deposit;
  perform public.add_credit(placed.customer_id, -used, 'applied', p_order, new_deposit);
  update public.customer_orders set paid = paid + used, credit_applied = credit_applied + used where id = p_order;
  return used;
end;
$$;
revoke all on function public.apply_credit(uuid) from public, anon, authenticated;

-- Un pedido que se anula, se cancela o vuelve a apartado devuelve el saldo que usó.
create function public.return_credit_after_order()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.customer_order_deposits set removed_at = now(), removed_by = (select auth.uid())
  where order_id = new.id and method = 'credit' and removed_at is null;
  perform public.add_credit(new.customer_id, new.credit_applied, 'returned', new.id);
  update public.customer_orders set paid = paid - credit_applied, credit_applied = 0 where id = new.id;
  return null;
end;
$$;
revoke all on function public.return_credit_after_order() from public, anon, authenticated;
create trigger return_credit_after_order_closed
  after update of status on public.customer_orders
  for each row when (new.credit_applied > 0 and old.status <> new.status and new.status in ('reserved', 'voided', 'cancelled', 'expired'))
  execute function public.return_credit_after_order();

-- El cliente ve su saldo en su cuenta.
create function public.my_credit()
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select public.credit_balance((select id from public.customers where profile_id = (select auth.uid())));
$$;
revoke all on function public.my_credit() from public, anon;
grant execute on function public.my_credit() to authenticated;

create function public.cart_json(p_order uuid)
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

revoke all on function public.price_order(uuid) from public, anon, authenticated;
revoke all on function public.release_order(uuid, text) from public, anon, authenticated;
revoke all on function public.cart_customer(uuid) from public, anon, authenticated;
revoke all on function public.cart_json(uuid) from public, anon, authenticated;

-- Código del cliente ----------------------------------------------------------
-- Se cancela solo con 2 pedidos cancelados seguidos o 3 en total. Reactivarlo
-- cuesta RD$390; después, un solo cancelado lo cancela para siempre.
alter table public.customers
  add column reactivated_at timestamptz,
  add column reactivated_by uuid references public.profiles(id) on delete set null,
  add column reactivation_deposit numeric(10, 2),
  add column permanently_cancelled boolean not null default false,
  add constraint customers_permanent_check check (not permanently_cancelled or not is_active);

create or replace function public.cancel_code_after_cancelled_orders()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  buyer public.customers;
  total integer;
  in_a_row integer;
begin
  if new.status <> 'cancelled' then return null; end if;
  select * into buyer from public.customers where id = new.customer_id and is_active for update;
  if not found then return null; end if;

  select count(*) into total from public.customer_orders
  where customer_id = buyer.id and status = 'cancelled';
  select count(*) filter (where recent.status = 'cancelled') into in_a_row
  from (
    select placed.status from public.customer_orders placed
    where placed.customer_id = buyer.id and placed.resolved_at is not null
    order by placed.resolved_at desc
    limit 2
  ) recent;

  if buyer.reactivated_at is not null or total >= 3 or in_a_row = 2 then
    update public.customers
    set is_active = false,
        permanently_cancelled = buyer.reactivated_at is not null,
        cancel_reason = case
          when buyer.reactivated_at is not null then 'Pedido cancelado después de la reactivación. Depósito perdido.'
          when in_a_row = 2 then 'Dos pedidos cancelados seguidos'
          else 'Tres pedidos cancelados'
        end,
        status_changed_at = clock_timestamp(),
        status_changed_by = null
    where id = buyer.id;
  end if;
  return null;
end;
$$;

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
  if p_active and exists (select 1 from public.customers where id = p_customer and permanently_cancelled) then
    raise exception 'CODE_PERMANENTLY_CANCELLED' using errcode = '22023';
  end if;
  update public.customers
  set is_active = p_active,
      cancel_reason = case when p_active then null else 'Cancelado por administración' end,
      reactivated_at = case when p_active then clock_timestamp() else reactivated_at end,
      reactivated_by = case when p_active then (select auth.uid()) else reactivated_by end,
      reactivation_deposit = case when p_active then 390 else reactivation_deposit end,
      status_changed_at = clock_timestamp(),
      status_changed_by = (select auth.uid())
  where id = p_customer and is_active <> p_active;
end;
$$;

-- Al cancelar un código, sus apartados se liberan.
create function public.release_cancelled_customer_carts()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  cart uuid;
begin
  for cart in select id from public.customer_orders where customer_id = new.id and status = 'reserved' and paid = 0 loop
    perform public.release_order(cart, 'expired');
  end loop;
  return null;
end;
$$;
revoke all on function public.release_cancelled_customer_carts() from public, anon, authenticated;
create trigger release_carts_after_code_cancelled
  after update of is_active on public.customers
  for each row when (old.is_active and not new.is_active)
  execute function public.release_cancelled_customer_carts();

-- La web lo consulta al entrar: con el código cancelado, la sesión se cierra.
create function public.my_code_status()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case when is_active then 'active' when permanently_cancelled then 'permanent' else 'cancelled' end
  from public.customers where profile_id = (select auth.uid());
$$;
revoke all on function public.my_code_status() from public, anon;
grant execute on function public.my_code_status() to authenticated;

-- Apartados -------------------------------------------------------------------
-- El carrito del cliente. Sus unidades quedan apartadas 9 días desde el primer artículo.
create function public.get_cart(p_customer uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  buyer public.customers := public.cart_customer(p_customer);
  cart public.customer_orders;
begin
  select * into cart from public.customer_orders
  where customer_id = buyer.id and status = 'reserved' for update;
  if cart.id is null then
    return null;
  end if;
  if cart.paid = 0 and cart.created_at <= now() - interval '9 days' then
    perform public.release_order(cart.id, 'expired');
    return null;
  end if;
  if p_customer is null and cart.source = 'web' and cart.paid = 0 then
    -- Lo que puso la tienda se queda. Lo que se quitó de la web sale del carrito y vuelve a las existencias.
    with removed as (
      delete from public.customer_order_items item
      using public.inventory_variants variant, public.inventory_products product
      where item.order_id = cart.id and variant.id = item.variant_id
        and product.id = variant.product_id and not product.is_listed
      returning item.variant_id, item.quantity
    )
    update public.inventory_variants variant
    set stock = variant.stock + removed.quantity
    from removed where variant.id = removed.variant_id;
    if not exists (select 1 from public.customer_order_items where order_id = cart.id) then
      delete from public.customer_orders where id = cart.id;
      return null;
    end if;
  end if;
  perform public.price_order(cart.id);
  return public.cart_json(cart.id);
end;
$$;
revoke all on function public.get_cart(uuid) from public, anon;
grant execute on function public.get_cart(uuid) to authenticated;

-- Deja un artículo del carrito en la cantidad indicada (0 lo quita).
create function public.set_cart_item(p_variant uuid, p_quantity integer, p_customer uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  buyer public.customers := public.cart_customer(p_customer);
  cart public.customer_orders;
  cart_source text := case when p_customer is null then 'web' else 'store' end;
  current_stock integer;
  previous integer := 0;
  can_sell boolean;
  -- Máximo de unidades de un mismo producto por pedido, sumando sus colores y tallas ("lib/limits.ts").
  product_limit constant integer := 24;
  others integer;
begin
  if p_quantity is null or p_quantity not between 0 and 10000 then
    raise exception 'INVALID_QUANTITY' using errcode = '22023';
  end if;
  if not buyer.is_active and p_quantity > 0 then
    raise exception 'CUSTOMER_CODE_CANCELLED' using errcode = '23514';
  end if;
  select * into cart from public.customer_orders
  where customer_id = buyer.id and status = 'reserved' for update;
  if cart.paid = 0 and cart.created_at <= now() - interval '9 days' then
    perform public.release_order(cart.id, 'expired');
    cart := null;
  end if;

  select variant.stock,
    product.is_listed or (cart_source = 'store' and not product.needs_data and product.retail_price is not null)
  into current_stock, can_sell
  from public.inventory_variants variant
  join public.inventory_products product on product.id = variant.product_id
  where variant.id = p_variant for update of variant;
  if cart.id is not null then
    select coalesce(max(quantity), 0) into previous
    from public.customer_order_items where order_id = cart.id and variant_id = p_variant;
    if p_customer is not null then
      perform public.take_cart(cart.id);
    end if;
  end if;
  -- Bajar la cantidad de algo que ya tenía siempre se puede.
  if p_quantity > previous and can_sell is not true then
    raise exception 'PRODUCT_NOT_AVAILABLE' using errcode = '22023';
  end if;
  if p_quantity > previous and not (p_customer is not null and (select public.has_admin_role())) then
    select coalesce(sum(item.quantity), 0) into others
    from public.customer_order_items item
    join public.inventory_variants variant on variant.id = item.variant_id
    where item.order_id = cart.id and item.variant_id <> p_variant
      and variant.product_id = (select product_id from public.inventory_variants where id = p_variant);
    if others + p_quantity > product_limit then
      raise exception 'PRODUCT_LIMIT' using errcode = '22023', detail = greatest(product_limit - others, 0)::text;
    end if;
  end if;
  if p_quantity - previous > current_stock then
    raise exception 'OUT_OF_STOCK' using errcode = '22023';
  end if;
  update public.inventory_variants set stock = stock + previous - p_quantity where id = p_variant;

  if p_quantity = 0 then
    delete from public.customer_order_items where order_id = cart.id and variant_id = p_variant;
    if not exists (select 1 from public.customer_order_items where order_id = cart.id) then
      if cart.paid > 0 then
        raise exception 'BELOW_DEPOSIT' using errcode = '22023';
      end if;
      delete from public.customer_orders where id = cart.id;
      cart := null;
    end if;
  else
    if cart.id is null then
      insert into public.customer_orders (customer_id, status, source, seller_id, seller_name)
      values (
        buyer.id, 'reserved', cart_source,
        case when cart_source = 'store' then (select auth.uid()) end,
        case when cart_source = 'store' then (select full_name from public.profiles where id = (select auth.uid())) end
      ) returning * into cart;
    end if;
    insert into public.customer_order_items (order_id, variant_id, product_name, option_name, quantity, unit_price)
    values (cart.id, p_variant, '', '', p_quantity, 1)
    on conflict (order_id, variant_id) do update set quantity = excluded.quantity;
  end if;

  if cart.id is not null then
    perform public.price_order(cart.id);
    -- El pedido no puede quedar por debajo de lo que el cliente ya abonó.
    if p_quantity < previous and exists (select 1 from public.customer_orders where id = cart.id and total < paid) then
      raise exception 'BELOW_DEPOSIT' using errcode = '22023';
    end if;
  end if;
  return jsonb_build_object(
    'cart', case when cart.id is not null then public.cart_json(cart.id) end,
    'available', current_stock + previous
  );
end;
$$;
revoke all on function public.set_cart_item(uuid, integer, uuid) from public, anon;
grant execute on function public.set_cart_item(uuid, integer, uuid) to authenticated;

-- El cliente finaliza (o el personal por él). Por delivery queda confirmado y se paga
-- al recibir; por agencia se paga antes y espera a que administración revise el
-- comprobante. Repetirlo no hace nada.
create function public.confirm_order(
  p_order uuid, p_total numeric, p_note text, p_checkout jsonb, p_delivery jsonb default null, p_customer uuid default null
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  buyer public.customers := public.cart_customer(p_customer);
  cart public.customer_orders;
  temporary boolean := false;
  place_province text := trim(p_delivery ->> 'province');
  place_municipality text := trim(p_delivery ->> 'municipality');
  place_sector text := trim(p_delivery ->> 'sector');
  place_address text := trim(p_delivery ->> 'address');
  method text := p_checkout ->> 'method';
  payment text := p_checkout ->> 'payment';
  transfer numeric := round((p_checkout ->> 'transfer')::numeric, 2);
  order_total numeric;
  due numeric;
begin
  select * into cart from public.customer_orders
  where id = p_order and customer_id = buyer.id for update;
  if cart.id is null or cart.status = 'expired'
    or (cart.status = 'reserved' and cart.paid = 0 and cart.created_at <= now() - interval '9 days')
  then
    raise exception 'CART_EXPIRED' using errcode = '22023';
  end if;
  if cart.status <> 'reserved' then
    return cart.number;
  end if;

  if method is null or method not in ('delivery', 'agency')
    or payment is null or payment not in ('cash', 'transfer', 'mixed')
    or (method = 'agency' and payment <> 'transfer')
  then
    raise exception 'INVALID_CHECKOUT' using errcode = '22023';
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
      where id = buyer.id
      returning * into buyer;
    end if;
  end if;
  if not buyer.is_active then
    raise exception 'CUSTOMER_CODE_CANCELLED' using errcode = '23514';
  end if;
  if buyer.needs_data then
    raise exception 'CUSTOMER_DATA_INCOMPLETE' using errcode = '23514';
  end if;
  if p_customer is null and cart.source = 'web' and cart.paid = 0 and exists (
    select 1 from public.customer_order_items item
    join public.inventory_variants variant on variant.id = item.variant_id
    join public.inventory_products product on product.id = variant.product_id
    where item.order_id = cart.id and not product.is_listed
  ) then
    raise exception 'PRODUCT_NOT_AVAILABLE' using errcode = '22023';
  end if;

  if p_customer is not null then
    perform public.take_cart(cart.id);
  end if;
  -- El envío depende de a dónde va.
  update public.customer_orders
  set delivery_province = case when temporary then place_province end,
      delivery_municipality = case when temporary then place_municipality end,
      delivery_sector = case when temporary then place_sector end,
      delivery_address = case when temporary then place_address end,
      delivery_route_id = case when temporary then public.resolve_delivery_route(place_province, place_municipality) end
  where id = cart.id;
  perform public.price_order(cart.id);
  -- El cliente nunca paga un total distinto del que vio.
  select total into order_total from public.customer_orders where id = cart.id;
  if order_total is distinct from round(p_total, 2) then
    raise exception 'PRICE_CHANGED' using errcode = '22023';
  end if;
  due := greatest(order_total - cart.paid - public.apply_credit(cart.id), 0);
  if due = 0 then
    payment := 'cash';
  end if;
  if payment = 'mixed' and (transfer is null or transfer <= 0 or transfer >= due) then
    raise exception 'INVALID_TRANSFER' using errcode = '22023';
  end if;
  update public.customer_orders
  set status = 'confirmed', confirmed_at = now(), note = nullif(trim(p_note), ''),
      delivery_method = method, payment_method = payment,
      transfer_amount = case payment when 'cash' then 0 when 'transfer' then due else transfer end
  where id = cart.id;
  if method = 'agency' and due > 0 then
    perform public.add_payment(cart.id, p_checkout ->> 'voucher');
    update public.customer_orders set confirmed_at = null where id = cart.id;
  end if;
  return cart.number;
end;
$$;
revoke all on function public.confirm_order(uuid, numeric, text, jsonb, jsonb, uuid) from public, anon;
grant execute on function public.confirm_order(uuid, numeric, text, jsonb, jsonb, uuid) to authenticated;

-- Otro comprobante después de un rechazo: el cliente desde la web o el personal por él.
create function public.submit_payment(p_order uuid, p_voucher text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  placed public.customer_orders;
begin
  select * into placed from public.customer_orders
  where id = p_order and (
    customer_id = (select id from public.customers where profile_id = (select auth.uid()))
    or (select public.has_staff_role(array['admin', 'seller']))
  ) for update;
  if placed.id is null or placed.status <> 'payment_rejected' then
    raise exception 'WRONG_STATUS' using errcode = '22023';
  end if;
  if placed.paid = placed.credit_applied and placed.payment_due_at <= now() then
    raise exception 'PAYMENT_EXPIRED' using errcode = '22023';
  end if;
  perform public.add_payment(p_order, p_voucher);
end;
$$;
revoke all on function public.submit_payment(uuid, text) from public, anon;
grant execute on function public.submit_payment(uuid, text) to authenticated;

-- Solo administración. Rechazado: el cliente tiene 24 horas para enviar otro comprobante.
-- "p_received" es lo que dice el comprobante: lo que sobre queda como saldo a favor
-- del cliente si "p_keep_excess"; si no, hay que devolvérselo.
create function public.admin_review_payment(
  p_order uuid, p_approved boolean, p_reason text default null, p_reference text default null, p_hash text default null,
  p_received numeric default null, p_keep_excess boolean default true
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  placed public.customer_orders;
  excess numeric;
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  select * into placed from public.customer_orders where id = p_order and status = 'payment_review' for update;
  if not found or p_approved is null then
    raise exception 'WRONG_STATUS' using errcode = '22023';
  end if;
  if p_approved and public.voucher_reference_key(p_reference) is null then
    raise exception 'REFERENCE_REQUIRED' using errcode = '22023';
  end if;
  select coalesce(round(p_received, 2) - amount, 0) into excess
  from public.customer_order_payments where order_id = p_order and status = 'submitted';
  if p_approved and excess < 0 then
    raise exception 'RECEIVED_LESS' using errcode = '22023';
  end if;
  excess := case when p_approved and p_keep_excess then excess else 0 end;
  if excess > 0 then
    perform public.add_credit(placed.customer_id, excess, 'excess', p_order);
  end if;
  update public.customer_order_payments
  set credited = excess, status = case when p_approved then 'approved' else 'rejected' end,
      reference = coalesce(nullif(trim(p_reference), ''), reference), image_hash = coalesce(p_hash, image_hash),
      reason = case when not p_approved then nullif(trim(p_reason), '') end,
      reviewed_at = now(), reviewed_by = (select auth.uid())
  where order_id = p_order and status = 'submitted';
  update public.customer_orders
  set status = case when p_approved then 'confirmed' else 'payment_rejected' end,
      confirmed_at = case when p_approved then now() end,
      payment_reason = case when not p_approved then nullif(trim(p_reason), '') end,
      payment_due_at = case when not p_approved then now() + interval '24 hours' end
  where id = p_order;
end;
$$;
revoke all on function public.admin_review_payment(uuid, boolean, text, text, text, numeric, boolean) from public, anon;
grant execute on function public.admin_review_payment(uuid, boolean, text, text, text, numeric, boolean) to authenticated;

-- Guarda lo leído en un comprobante, para compararlo con los que lleguen después.
create function public.admin_save_voucher_reading(p_payment uuid, p_reading jsonb, p_reference text, p_hash text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  update public.customer_order_payments
  set reading = p_reading, reference = nullif(trim(p_reference), ''), image_hash = p_hash
  where id = p_payment and status = 'submitted';
end;
$$;
revoke all on function public.admin_save_voucher_reading(uuid, jsonb, text, text) from public, anon;
grant execute on function public.admin_save_voucher_reading(uuid, jsonb, text, text) to authenticated;

-- Quién envió antes el mismo comprobante, por su referencia o por su foto.
create function public.voucher_matches(p_reference text, p_hash text, p_except uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', payment.id, 'status', payment.status, 'amount', payment.amount, 'created_at', payment.created_at,
      'reference', payment.reference, 'order_number', placed.number, 'customer_code', customer.code,
      'customer', concat_ws(' ', customer.first_name, customer.last_name)
    ) order by payment.created_at), '[]'::jsonb)
    from public.customer_order_payments payment
    join public.customer_orders placed on placed.id = payment.order_id
    join public.customers customer on customer.id = placed.customer_id
    where payment.id is distinct from p_except
      and (payment.reference_key = public.voucher_reference_key(p_reference) or payment.image_hash = p_hash)
  );
end;
$$;
revoke all on function public.voucher_matches(text, text, uuid) from public, anon;
grant execute on function public.voucher_matches(text, text, uuid) to authenticated;

-- Los últimos pedidos del cliente de la cuenta abierta.
create function public.my_orders()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(to_jsonb(recent) order by recent.number desc), '[]'::jsonb)
  from (
    select placed.id, placed.number, placed.status, placed.units, placed.total, placed.paid, placed.credit_applied, placed.invoice_number, placed.created_at,
      placed.delivery_method, placed.transfer_amount, placed.payment_reason, placed.payment_due_at, placed.shipping_info,
      placed.public_token, placed.delivery_date
    from public.customer_orders placed
    join public.customers customer on customer.id = placed.customer_id
    where customer.profile_id = (select auth.uid()) and placed.status not in ('expired', 'reserved')
    order by placed.number desc
    limit 20
  ) recent;
$$;
revoke all on function public.my_orders() from public, anon;
grant execute on function public.my_orders() to authenticated;

-- Elimina los apartados de 9 días y anula, sin falta para el cliente, los pedidos con
-- el pago rechazado hace 24 horas.
create function public.close_overdue_orders()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  overdue record;
begin
  for overdue in
    select id, status from public.customer_orders
    where paid = credit_applied and ((status = 'reserved' and created_at <= now() - interval '9 days')
      or (status = 'payment_rejected' and payment_due_at <= now()))
    order by id for update skip locked
  loop
    if overdue.status = 'payment_rejected' then
      update public.customer_orders set payment_reason = 'No se envió un pago nuevo en 24 horas' where id = overdue.id;
    end if;
    perform public.release_order(overdue.id, case overdue.status when 'reserved' then 'expired' else 'voided' end);
  end loop;
end;
$$;
revoke all on function public.close_overdue_orders() from public, anon, authenticated;
select cron.schedule('winkel-pedidos-vencidos', '*/10 * * * *', 'select public.close_overdue_orders()');

-- Preparación -----------------------------------------------------------------
create function public.require_order_staff(p_roles text[])
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (select public.has_staff_role(p_roles)) then
    raise exception 'STAFF_REQUIRED' using errcode = '42501';
  end if;
end;
$$;
revoke all on function public.require_order_staff(text[]) from public, anon, authenticated;

-- Al imprimir los conduces. Los que ya se imprimieron no cambian.
create function public.collect_orders(p_orders uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin', 'packer']);
  update public.customer_orders set status = 'collecting'
  where id = any (p_orders) and status = 'confirmed';
end;
$$;
revoke all on function public.collect_orders(uuid[]) from public, anon;
grant execute on function public.collect_orders(uuid[]) to authenticated;

create function public.start_preparing(p_order uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin', 'packer']);
  update public.customer_orders set status = 'preparing'
  where id = p_order and status in ('collecting', 'preparing');
  if not found then
    raise exception 'WRONG_STATUS' using errcode = '22023';
  end if;
end;
$$;
revoke all on function public.start_preparing(uuid) from public, anon;
grant execute on function public.start_preparing(uuid) to authenticated;

-- Cada lectura del lector de barras marca una unidad.
create function public.scan_order_item(p_order uuid, p_barcode text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  item public.customer_order_items;
begin
  perform public.require_order_staff(array['admin', 'packer']);
  perform 1 from public.customer_orders where id = p_order and status = 'preparing' for update;
  if not found then
    raise exception 'WRONG_STATUS' using errcode = '22023';
  end if;
  select line.* into item from public.customer_order_items line
  join public.inventory_variants variant on variant.id = line.variant_id
  where line.order_id = p_order and variant.barcode = trim(p_barcode);
  if item.variant_id is null then
    raise exception 'NOT_IN_ORDER' using errcode = '22023';
  end if;
  if item.scanned >= item.quantity then
    raise exception 'ALREADY_COMPLETE' using errcode = '22023';
  end if;
  update public.customer_order_items set scanned = scanned + 1
  where order_id = p_order and variant_id = item.variant_id;
  return jsonb_build_object('variant_id', item.variant_id, 'scanned', item.scanned + 1);
end;
$$;
revoke all on function public.scan_order_item(uuid, text) from public, anon;
grant execute on function public.scan_order_item(uuid, text) to authenticated;

-- "p_fragile" son las hojas de «Frágil» que lleva el pedido.
create function public.pack_order(p_order uuid, p_packages integer, p_fragile integer default 0)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin', 'packer']);
  if exists (select 1 from public.customer_order_items where order_id = p_order and scanned < quantity) then
    raise exception 'ORDER_INCOMPLETE' using errcode = '22023';
  end if;
  if p_packages is null or p_packages not between 1 and 200 then
    raise exception 'INVALID_PACKAGES' using errcode = '22023';
  end if;
  update public.customer_orders set status = 'packed', packages = p_packages, fragile_sheets = coalesce(p_fragile, 0)
  where id = p_order and status = 'preparing';
  if not found then
    raise exception 'WRONG_STATUS' using errcode = '22023';
  end if;
end;
$$;
revoke all on function public.pack_order(uuid, integer, integer) from public, anon;
grant execute on function public.pack_order(uuid, integer, integer) to authenticated;

-- Sale por una agencia de transporte, no por el delivery de la empresa.
create function public.ship_order(p_order uuid, p_info text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin']);
  update public.customer_orders set status = 'shipped', shipping_info = nullif(trim(p_info), '')
  where id = p_order and status = 'packed' and delivery_method = 'agency';
  if not found then
    raise exception 'WRONG_STATUS' using errcode = '22023';
  end if;
end;
$$;
revoke all on function public.ship_order(uuid, text) from public, anon;
grant execute on function public.ship_order(uuid, text) to authenticated;

-- delivered: facturado, ya se cobró y se entregó; decide el tipo de cliente en su
-- primera compra. voided: el cliente lo anuló, sin falta. cancelled: por
-- irresponsabilidad, cuenta como falta. Los dos últimos devuelven las unidades.
-- La vendedora solo anula o cancela mientras el pedido no se haya mandado a recolectar.
create or replace function public.staff_resolve_order(p_order uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_status text;
  deposit numeric;
begin
  perform public.require_order_staff(array['admin', 'seller']);
  select status, paid into current_status, deposit from public.customer_orders where id = p_order for update;
  -- Un pedido con abono solo lo anula o cancela administración: hay dinero que devolver.
  if current_status not in ('reserved', 'confirmed') or p_status = 'delivered' or deposit > 0 then
    perform public.require_order_staff(array['admin']);
  end if;
  if p_status = 'delivered' and current_status in ('packed', 'shipped', 'received') then
    update public.customer_orders set status = 'delivered', resolved_by = (select auth.uid()) where id = p_order;
  elsif p_status = 'voided' and current_status = 'reserved' then
    update public.customer_orders set resolved_by = (select auth.uid()) where id = p_order;
    perform public.release_order(p_order, 'expired');
  elsif p_status in ('voided', 'cancelled')
    and current_status in ('payment_review', 'payment_rejected', 'confirmed', 'collecting', 'preparing', 'packed', 'shipped', 'received')
  then
    update public.customer_orders set resolved_by = (select auth.uid()) where id = p_order;
    perform public.release_order(p_order, p_status);
  else
    raise exception 'WRONG_STATUS' using errcode = '22023';
  end if;
end;
$$;

-- Cuántos pedidos hay en cada estado y cuántos apartados están por vencer. A la
-- vendedora se le avisa de los suyos y de los hechos en la web.
create function public.order_counts()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  counts jsonb;
  due integer;
  transfers integer;
begin
  perform public.require_order_staff(array['admin', 'seller', 'packer']);
  select coalesce(jsonb_object_agg(status, total), '{}'::jsonb) into counts from (
    select status, count(*) as total from public.customer_orders
    where status not in ('delivered', 'voided', 'cancelled', 'expired') group by status
  ) open_orders;
  select count(*) into due from public.customer_orders
  where status = 'reserved' and paid = 0 and created_at <= now() - interval '7 days'
    and ((select public.has_admin_role())
      or ((select public.has_staff_role(array['seller'])) and (source = 'web' or seller_id = (select auth.uid()))));
  -- Comprobantes que subieron los delivery al cobrar y faltan por confirmar.
  select count(*) into transfers from public.customer_order_payments payment
  join public.customer_orders placed on placed.id = payment.order_id
  where payment.status = 'submitted' and placed.status = 'packed';
  return counts || jsonb_build_object('due', due, 'transfers', transfers);
end;
$$;
revoke all on function public.order_counts() from public, anon;
grant execute on function public.order_counts() to authenticated;

commit;
