-- Avisos al cliente cuando se le retira un artículo o cambia un precio.
-- Se puede ejecutar más de una vez.
create extension if not exists pg_net;

-- Qué precio cambió en cada pedido. En un apartado lo anuncia Winky en la página ("seen_at") y se manda por
-- WhatsApp; en uno que ya tiene salida va con su factura nueva ("notice_id").
create table if not exists public.price_changes (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.customer_orders(id) on delete cascade,
  notice_id uuid references public.order_notices(id) on delete cascade,
  product_id uuid not null references public.inventory_products(id) on delete cascade,
  product_name text not null,
  old_price numeric(12, 2) not null,
  new_price numeric(12, 2) not null,
  offer_kind text check (offer_kind in ('offer', 'clearance')),
  created_at timestamptz not null default clock_timestamp(),
  seen_at timestamptz,
  claimed_at timestamptz,
  attempts integer not null default 0,
  done_at timestamptz
);
create index if not exists price_changes_order_idx on public.price_changes (order_id);
create index if not exists price_changes_pending_idx on public.price_changes (created_at) where done_at is null and notice_id is null;
alter table public.price_changes enable row level security;
revoke all on public.price_changes from public, anon, authenticated, service_role;
grant select, update on public.price_changes to service_role;

-- Los cambios de precio esperan unos minutos, para juntar varios en un solo mensaje.
alter table public.order_notices add column if not exists send_after timestamptz not null default now();

drop function if exists public.add_order_notice(uuid);
create or replace function public.add_order_notice(p_order uuid, p_wait interval default '0')
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  notice uuid;
begin
  -- Si el anterior no ha salido, sirve el mismo: lleva la prefactura como esté al enviarse. Uno viejo vuelve a contar desde hoy.
  update public.order_notices set created_at = now(), attempts = 0, send_after = now() + p_wait
  where order_id = p_order and claimed_at is null returning id into notice;
  if notice is null then
    insert into public.order_notices (order_id, kind, send_after)
    values (p_order, case when exists (select 1 from public.order_notices where order_id = p_order) then 'changed' else 'confirmed' end, now() + p_wait)
    returning id into notice;
  end if;
  return notice;
end;
$$;
revoke all on function public.add_order_notice(uuid, interval) from public, anon, authenticated;

create or replace function public.claim_order_notices()
returns table (id uuid, order_id uuid, kind text, whatsapp_at timestamptz, email_at timestamptz)
language sql
security definer
set search_path = ''
as $$
  update public.order_notices notice
  set claimed_at = now(), attempts = notice.attempts + 1
  where notice.id in (
    select waiting.id from public.order_notices waiting
    where waiting.done_at is null and waiting.attempts < 5 and waiting.created_at > now() - interval '1 day' and waiting.send_after <= now()
      and (waiting.claimed_at is null or waiting.claimed_at < now() - interval '5 minutes')
    order by waiting.created_at limit 20 for update skip locked
  )
  returning notice.id, notice.order_id, notice.kind, notice.whatsapp_at, notice.email_at;
$$;
revoke all on function public.claim_order_notices() from public, anon, authenticated;
grant execute on function public.claim_order_notices() to service_role;

-- Pone al día los precios de un apartado y anota los que cambiaron. Las cantidades son las mismas antes y después.
create or replace function public.refresh_cart_prices(p_order uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  before jsonb;
begin
  -- Todas las opciones de un producto cuestan lo mismo.
  select jsonb_object_agg(variant.product_id, item.unit_price) into before
  from public.customer_order_items item join public.inventory_variants variant on variant.id = item.variant_id
  where item.order_id = p_order;
  perform public.price_order(p_order);
  insert into public.price_changes (order_id, product_id, product_name, old_price, new_price, offer_kind)
  select distinct on (product.id) p_order, product.id, product.name, (before ->> product.id::text)::numeric, item.unit_price,
    case when item.on_offer and item.unit_price = product.offer_price then product.offer_kind end
  from public.customer_order_items item
  join public.inventory_variants variant on variant.id = item.variant_id
  join public.inventory_products product on product.id = variant.product_id
  where item.order_id = p_order and item.unit_price <> (before ->> product.id::text)::numeric;
end;
$$;
revoke all on function public.refresh_cart_prices(uuid) from public, anon, authenticated;

-- Cambia el precio de un producto en un pedido con salida y deja lista su factura nueva.
-- No se toca lo que ya está pagado, y una oferta que terminó no le sube el precio a quien compró con ella.
create or replace function public.reprice_confirmed_order(p_order uuid, p_product uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  placed public.customer_orders;
  edited public.customer_orders;
  product public.inventory_products;
  offered numeric;
  was numeric;
  was_offer boolean;
  bought integer;
  price numeric;
  settled numeric;
  kept jsonb;
  subtotal numeric;
  regular numeric;
begin
  select * into placed from public.customer_orders
  where id = p_order and status in ('confirmed', 'collecting', 'preparing', 'packed') for update;
  settled := placed.paid + case when placed.delivery_method = 'agency' then placed.transfer_amount else 0 end;
  if placed.id is null or (settled > 0 and settled >= placed.total)
    or exists (select 1 from public.customer_order_payments where order_id = p_order and status = 'submitted')
  then
    return;
  end if;
  select * into product from public.inventory_products where id = p_product;
  select max(item.unit_price), bool_or(item.on_offer), sum(item.quantity) into was, was_offer, bought
  from public.customer_order_items item join public.inventory_variants variant on variant.id = item.variant_id
  where item.order_id = p_order and variant.product_id = p_product;
  if was is null or product.retail_price is null then
    return;
  end if;
  offered := public.current_offer(product.offer_price, product.offer_starts_at, product.offer_ends_at, now());
  price := least(offered, product.retail_price);
  if placed.wholesale then
    bought := bought - coalesce((select sum((entry ->> 'units')::integer) from jsonb_array_elements(placed.promotions) entry where entry ->> 'product_id' = p_product::text), 0);
    price := least(price, (
      select tier.price from public.inventory_wholesale_tiers tier
      where tier.product_id = p_product and tier.min_quantity <= greatest(bought, 1) order by tier.min_quantity desc limit 1
    ));
  end if;
  if price = was or (was_offer and price > was) then
    return;
  end if;

  update public.customer_order_items item set unit_price = price, on_offer = was_offer or offered is not null
  from public.inventory_variants variant
  where item.order_id = p_order and variant.id = item.variant_id and variant.product_id = p_product;
  -- Lo que un combo regala sigue siendo regalo con el precio nuevo.
  select coalesce(jsonb_agg(case when entry ->> 'product_id' = p_product::text and (entry ->> 'units')::integer > 0
    then entry || jsonb_build_object('amount', greatest(round((entry ->> 'amount')::numeric + (price - was) * (entry ->> 'units')::integer, 2), 0))
    else entry end), '[]'::jsonb)
  into kept from jsonb_array_elements(placed.promotions) entry;
  select sum(quantity * unit_price), coalesce(sum(quantity * unit_price) filter (where not on_offer), 0) into subtotal, regular
  from public.customer_order_items where order_id = p_order;
  select subtotal - coalesce(sum((entry ->> 'amount')::numeric), 0),
    greatest(regular - coalesce(sum((entry ->> 'amount')::numeric) filter (where not coalesce((
      select item.on_offer from public.customer_order_items item join public.inventory_variants variant on variant.id = item.variant_id
      where item.order_id = p_order and variant.product_id = (entry ->> 'product_id')::uuid limit 1
    ), true)), 0), 0)
  into subtotal, regular from jsonb_array_elements(kept) entry;
  update public.customer_orders
  set promotions = kept, promo_discount = (select coalesce(sum((entry ->> 'amount')::numeric), 0) from jsonb_array_elements(kept) entry),
      shipping_cost = case when shipping_override is null and regular >= 10000 then 0 else shipping_cost end,
      -- Quien ya tenía su descuento lo conserva.
      discount = case
        when discount_override is not null then case when discount_override < subtotal then discount_override else 0 end
        when placed.discount > 0 or regular >= 10000 then round(regular * 0.05, 2) else 0 end
  where id = p_order;
  perform public.apply_order_benefits(p_order, subtotal, regular, true);
  update public.customer_orders
  set transfer_amount = case when delivery_method = 'agency' then transfer_amount else least(transfer_amount, greatest(total - paid, 0)) end
  where id = p_order returning * into edited;
  -- Ya abonó más de lo que costaría: se queda como estaba.
  if edited.total < settled then
    raise exception 'BELOW_DEPOSIT';
  end if;

  insert into public.price_changes (order_id, notice_id, product_id, product_name, old_price, new_price, offer_kind)
  values (p_order, public.add_order_notice(p_order, '5 minutes'), p_product, product.name, was, price, case when price = offered then product.offer_kind end);
  perform public.note_order(p_order, 'price', jsonb_build_object('name', product.name, 'from', was, 'to', price));
end;
$$;
revoke all on function public.reprice_confirmed_order(uuid, uuid) from public, anon, authenticated;

create or replace function public.reprice_product(p_product uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  placed record;
begin
  for placed in
    select wanted.id, wanted.status from public.customer_orders wanted
    where wanted.status in ('reserved', 'confirmed', 'collecting', 'preparing', 'packed') and exists (
      select 1 from public.customer_order_items item join public.inventory_variants variant on variant.id = item.variant_id
      where item.order_id = wanted.id and variant.product_id = p_product
    ) order by wanted.id
  loop
    begin
      if placed.status = 'reserved' then
        perform 1 from public.customer_orders where id = placed.id and status = 'reserved' for update;
        if found then
          perform public.refresh_cart_prices(placed.id);
        end if;
      else
        perform public.reprice_confirmed_order(placed.id, p_product);
      end if;
    exception when others then
      -- El precio se guarda aunque un pedido no se pueda poner al día.
      raise warning 'reprice_product %: %', placed.id, sqlerrm;
    end;
  end loop;
end;
$$;
revoke all on function public.reprice_product(uuid) from public, anon, authenticated;

-- Al terminar de guardar: el precio al detalle y los cuatro al por mayor se guardan juntos.
create or replace function public.price_was_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  product uuid := case when tg_table_name = 'inventory_products' then (to_jsonb(new) ->> 'id')::uuid else (to_jsonb(new) ->> 'product_id')::uuid end;
  handled text := coalesce(current_setting('winkel.repriced', true), '');
begin
  if position(product::text in handled) = 0 then
    perform set_config('winkel.repriced', handled || product::text, true);
    perform public.reprice_product(product);
  end if;
  return null;
end;
$$;
revoke all on function public.price_was_changed() from public, anon, authenticated;
drop trigger if exists product_price_changed on public.inventory_products;
create constraint trigger product_price_changed after update on public.inventory_products
  deferrable initially deferred for each row
  when ((new.retail_price, new.offer_price, new.offer_kind, new.offer_starts_at, new.offer_ends_at)
    is distinct from (old.retail_price, old.offer_price, old.offer_kind, old.offer_starts_at, old.offer_ends_at))
  execute function public.price_was_changed();
drop trigger if exists tier_price_changed on public.inventory_wholesale_tiers;
create constraint trigger tier_price_changed after update on public.inventory_wholesale_tiers
  deferrable initially deferred for each row when (new.price is distinct from old.price)
  execute function public.price_was_changed();

create or replace function public.get_cart(p_customer uuid default null)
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
  perform public.refresh_cart_prices(cart.id);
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
    if found then
      if not exists (select 1 from public.customer_order_items where order_id = cart.id) then
        delete from public.customer_orders where id = cart.id;
        return null;
      end if;
      perform public.price_order(cart.id);
    end if;
  end if;
  return public.cart_json(cart.id);
end;
$$;
revoke all on function public.get_cart(uuid) from public, anon;
grant execute on function public.get_cart(uuid) to authenticated;

-- Lo que Winky le cuenta al cliente en la página: los precios que cambiaron en su apartado y no ha visto.
create or replace function public.price_news()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', change.id, 'product_id', change.product_id, 'product_name', change.product_name,
    'old_price', change.old_price, 'new_price', change.new_price, 'offer_kind', change.offer_kind
  ) order by change.created_at), '[]'::jsonb)
  from public.price_changes change
  join public.customer_orders placed on placed.id = change.order_id and placed.status = 'reserved'
  join public.customers customer on customer.id = placed.customer_id and customer.profile_id = (select auth.uid())
  where change.seen_at is null and exists (
    select 1 from public.customer_order_items item join public.inventory_variants variant on variant.id = item.variant_id
    where item.order_id = placed.id and variant.product_id = change.product_id
  );
$$;
revoke all on function public.price_news() from public, anon;
grant execute on function public.price_news() to authenticated;

create or replace function public.price_news_seen(p_changes uuid[])
returns void
language sql
security definer
set search_path = ''
as $$
  update public.price_changes change set seen_at = now()
  from public.customer_orders placed, public.customers customer
  where change.id = any (p_changes) and change.seen_at is null and placed.id = change.order_id
    and customer.id = placed.customer_id and customer.profile_id = (select auth.uid());
$$;
revoke all on function public.price_news_seen(uuid[]) from public, anon;
grant execute on function public.price_news_seen(uuid[]) to authenticated;

-- Los apartados con cambios de precio por avisar: cuando pasan 5 minutos sin otro cambio, y de día.
create or replace function public.due_price_changes()
returns table (id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select change.id from public.price_changes change
  join public.customer_orders placed on placed.id = change.order_id and placed.status = 'reserved'
  where change.notice_id is null and change.done_at is null and change.attempts < 5
    and (change.claimed_at is null or change.claimed_at < now() - interval '5 minutes')
    and change.created_at > now() - interval '2 days'
    and extract(hour from now() at time zone 'America/Santo_Domingo') between 8 and 19
    and not exists (select 1 from public.price_changes newer where newer.order_id = change.order_id and newer.notice_id is null and newer.created_at > now() - interval '5 minutes')
    and exists (
      select 1 from public.customer_order_items item join public.inventory_variants variant on variant.id = item.variant_id
      where item.order_id = placed.id and variant.product_id = change.product_id
    );
$$;
revoke all on function public.due_price_changes() from public, anon, authenticated;

create or replace function public.claim_price_changes()
returns table (id uuid, order_id uuid, product_id uuid, product_name text, old_price numeric, new_price numeric, offer_kind text)
language sql
security definer
set search_path = ''
as $$
  with claimed as (
    update public.price_changes change set claimed_at = now(), attempts = change.attempts + 1
    where change.id in (
      select waiting.id from public.price_changes waiting
      where waiting.id in (select due.id from public.due_price_changes() due)
      order by waiting.order_id, waiting.created_at for update skip locked
    ) returning change.*
  )
  select claimed.id, claimed.order_id, claimed.product_id, claimed.product_name, claimed.old_price, claimed.new_price, claimed.offer_kind
  from claimed order by claimed.order_id, claimed.created_at;
$$;
revoke all on function public.claim_price_changes() from public, anon, authenticated;
grant execute on function public.claim_price_changes() to service_role;

-- La factura del enlace también dice qué precio cambió.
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
    ),
    'price_changes', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'notice_id', change.notice_id, 'product_id', change.product_id, 'product_name', change.product_name,
        'old_price', change.old_price, 'new_price', change.new_price, 'offer_kind', change.offer_kind
      ) order by change.created_at), '[]'::jsonb)
      from public.price_changes change where change.order_id = placed.id and change.notice_id is not null
    )
  )
  from public.customer_orders placed
  join public.customers customer on customer.id = placed.customer_id
  where placed.public_token = p_token
    and placed.units is not null
    and placed.status in ('reserved', 'confirmed', 'collecting', 'preparing', 'packed', 'shipped', 'received', 'delivered');
$$;

-- Cada 5 minutos: aplica las ofertas que empiezan o terminan solas y, si hay avisos por salir, le toca la puerta a la página.
-- La llamada lleva un número de un solo uso, así no hace falta guardar ninguna clave.
create table if not exists public.notice_pings (id uuid primary key default gen_random_uuid(), created_at timestamptz not null default now());
alter table public.notice_pings enable row level security;
revoke all on public.notice_pings from public, anon, authenticated, service_role;

create or replace function public.use_notice_ping(p_ping uuid)
returns boolean
language sql
security definer
set search_path = ''
as $$
  with used as (delete from public.notice_pings where id = p_ping and created_at > now() - interval '10 minutes' returning id)
  select exists (select 1 from used);
$$;
revoke all on function public.use_notice_ping(uuid) from public, anon, authenticated;
grant execute on function public.use_notice_ping(uuid) to service_role;

create or replace function public.notice_tick()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  product uuid;
  ping uuid;
begin
  for product in
    select id from public.inventory_products
    where offer_price is not null
      and ((offer_starts_at > now() - interval '20 minutes' and offer_starts_at <= now()) or (offer_ends_at > now() - interval '20 minutes' and offer_ends_at <= now()))
  loop
    perform public.reprice_product(product);
  end loop;
  delete from public.notice_pings where created_at < now() - interval '1 hour';
  if exists (select 1 from public.due_price_changes()) or exists (
    select 1 from public.order_notices where done_at is null and attempts < 5 and created_at > now() - interval '1 day' and send_after <= now()
      and (claimed_at is null or claimed_at < now() - interval '5 minutes')
  ) then
    insert into public.notice_pings default values returning id into ping;
    perform net.http_post(url := 'https://www.winkel.com.do/api/order-notices', body := '{}'::jsonb,
      headers := jsonb_build_object('Content-Type', 'application/json', 'X-Winkel-Ping', ping), timeout_milliseconds := 55000);
  end if;
end;
$$;
revoke all on function public.notice_tick() from public, anon, authenticated;
select cron.schedule('winkel-avisos-precio', '*/5 * * * *', 'select public.notice_tick()');

notify pgrst, 'reload schema';
