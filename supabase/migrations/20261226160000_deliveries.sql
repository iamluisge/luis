-- Entregas en la calle: ubicación del cliente, orden de la ruta, pruebas,
-- prefacturas, cambios y devoluciones.
begin;

-- Ubicación --------------------------------------------------------------------
-- La de la dirección fija se guarda en el cliente y sirve para los próximos
-- pedidos; la de una dirección temporal, solo en ese pedido.
alter table public.customers
  add column latitude double precision,
  add column longitude double precision,
  add column located_at timestamptz,
  add constraint customers_location_check check (num_nonnulls(latitude, longitude, located_at) in (0, 3));
alter table public.customer_orders
  add column latitude double precision,
  add column longitude double precision,
  add column located_at timestamptz,
  add constraint customer_orders_location_check check (num_nonnulls(latitude, longitude, located_at) in (0, 3)),
  add column location_requested_at timestamptz,
  add column route_position integer,
  -- Al entregar un pedido que ya tenía algo pagado.
  add column delivery_photo text unique,
  add column delivery_signature text unique;

-- Si cambia la dirección, la ubicación anterior ya no sirve.
create function public.forget_customer_location()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.latitude := null;
  new.longitude := null;
  new.located_at := null;
  return new;
end;
$$;
create trigger forget_customer_location_after_move
  before update of address, sector, municipality, province on public.customers
  for each row when (
    (old.address, old.sector, old.municipality, old.province) is distinct from (new.address, new.sector, new.municipality, new.province)
  ) execute function public.forget_customer_location();
create trigger forget_order_location_after_move
  before update of delivery_address, delivery_sector, delivery_municipality, delivery_province on public.customer_orders
  for each row when (
    (old.delivery_address, old.delivery_sector, old.delivery_municipality, old.delivery_province)
    is distinct from (new.delivery_address, new.delivery_sector, new.delivery_municipality, new.delivery_province)
  ) execute function public.forget_customer_location();

create function public.put_location(p_order uuid, p_latitude double precision, p_longitude double precision)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  placed public.customer_orders;
begin
  -- Solo puntos dentro de República Dominicana.
  if p_latitude is null or p_longitude is null
    or p_latitude not between 17.3 and 20.1 or p_longitude not between -72.1 and -68.2 then
    raise exception 'INVALID_LOCATION' using errcode = '22023';
  end if;
  select * into placed from public.customer_orders
  where id = p_order and delivery_method = 'delivery' and status in ('confirmed', 'collecting', 'preparing', 'packed') for update;
  if not found then
    raise exception 'WRONG_STATUS' using errcode = '22023';
  end if;
  if placed.delivery_address is not null then
    update public.customer_orders set latitude = p_latitude, longitude = p_longitude, located_at = now() where id = p_order;
  else
    update public.customers set latitude = p_latitude, longitude = p_longitude, located_at = now() where id = placed.customer_id;
  end if;
end;
$$;
revoke all on function public.put_location(uuid, double precision, double precision) from public, anon, authenticated;

-- El cliente abre el enlace sin iniciar sesión: ve lo mínimo y solo puede mandar su ubicación.
create function public.location_request(p_token uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'name', customer.first_name, 'number', placed.number,
    'province', case when placed.delivery_address is not null then placed.delivery_province else customer.province end,
    'municipality', case when placed.delivery_address is not null then placed.delivery_municipality else customer.municipality end,
    'sent', case when placed.delivery_address is not null then placed.located_at else customer.located_at end is not null
  )
  from public.customer_orders placed
  join public.customers customer on customer.id = placed.customer_id
  where placed.public_token = p_token and placed.delivery_method = 'delivery'
    and placed.status in ('confirmed', 'collecting', 'preparing', 'packed');
$$;
revoke all on function public.location_request(uuid) from public;
grant execute on function public.location_request(uuid) to anon, authenticated;

create function public.send_location(p_token uuid, p_latitude double precision, p_longitude double precision)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.put_location(
    (select id from public.customer_orders where public_token = p_token), p_latitude, p_longitude
  );
end;
$$;
revoke all on function public.send_location(uuid, double precision, double precision) from public;
grant execute on function public.send_location(uuid, double precision, double precision) to anon, authenticated;

-- De quién es la ruta: el delivery solo maneja la suya; administración, la que elija.
create function public.route_driver(p_driver uuid)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin', 'delivery']);
  return case when (select public.has_admin_role()) then p_driver else (select auth.uid()) end;
end;
$$;
revoke all on function public.route_driver(uuid) from public, anon, authenticated;

-- El personal la pone a mano si el cliente la mandó por otro lado.
create function public.set_order_location(p_order uuid, p_latitude double precision, p_longitude double precision)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin', 'delivery']);
  if not (select public.has_admin_role())
    and not exists (select 1 from public.customer_orders where id = p_order and assigned_to = (select auth.uid())) then
    raise exception 'WRONG_STATUS' using errcode = '22023';
  end if;
  perform public.put_location(p_order, p_latitude, p_longitude);
end;
$$;
revoke all on function public.set_order_location(uuid, double precision, double precision) from public, anon;
grant execute on function public.set_order_location(uuid, double precision, double precision) to authenticated;

-- A quién escribirle: un solo mensaje por cliente y dirección, aunque tenga varios pedidos.
create function public.location_recipients(p_orders uuid[], p_driver uuid default null)
returns table (token uuid, name text, phone text, number bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  driver uuid := public.route_driver(p_driver);
begin
  return query
  select distinct on (customer.id, case when placed.delivery_address is not null then placed.id end)
    placed.public_token, customer.first_name::text, customer.phone::text, placed.number::bigint
  from public.customer_orders placed
  join public.customers customer on customer.id = placed.customer_id
  where placed.id = any (p_orders) and placed.assigned_to = driver and customer.phone is not null
    and placed.delivery_method = 'delivery' and placed.status in ('confirmed', 'collecting', 'preparing', 'packed')
  order by customer.id, case when placed.delivery_address is not null then placed.id end, placed.number;
end;
$$;
revoke all on function public.location_recipients(uuid[], uuid) from public, anon;
grant execute on function public.location_recipients(uuid[], uuid) to authenticated;

create function public.mark_location_requested(p_orders uuid[], p_driver uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  driver uuid := public.route_driver(p_driver);
begin
  update public.customer_orders set location_requested_at = now()
  where id = any (p_orders) and assigned_to = driver;
end;
$$;
revoke all on function public.mark_location_requested(uuid[], uuid) from public, anon;
grant execute on function public.mark_location_requested(uuid[], uuid) to authenticated;

-- El orden en que se entrega; los pedidos que no vengan quedan sin orden.
create function public.save_route(p_orders uuid[], p_driver uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  driver uuid := public.route_driver(p_driver);
begin
  update public.customer_orders placed
  set route_position = array_position(p_orders, placed.id)
  where placed.assigned_to = driver and placed.status in ('confirmed', 'collecting', 'preparing', 'packed')
    and placed.route_position is distinct from array_position(p_orders, placed.id);
end;
$$;
revoke all on function public.save_route(uuid[], uuid) from public, anon;
grant execute on function public.save_route(uuid[], uuid) to authenticated;

-- Pruebas ---------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('delivery-proofs', 'delivery-proofs', false, 3145728, array['image/jpeg']);
create policy "Delivery upload their proofs" on storage.objects for insert to authenticated
  with check (bucket_id = 'delivery-proofs' and split_part(name, '/', 1) = (select auth.uid())::text
    -- El empacador sube la firma del delivery que recibe los pedidos.
    and (select public.has_staff_role(array['delivery', 'packer', 'admin'])));
create policy "Owner and admins read proofs" on storage.objects for select to authenticated
  using (bucket_id = 'delivery-proofs'
    and (split_part(name, '/', 1) = (select auth.uid())::text or (select public.has_admin_role())));

-- Una foto vale una sola vez y debe haberla subido quien la envía.
create function public.check_proof(p_photo text)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_photo is null or split_part(p_photo, '/', 1) <> (select auth.uid())::text
    or not exists (select 1 from storage.objects where bucket_id = 'delivery-proofs' and name = p_photo)
    or exists (select 1 from public.delivery_attempts where photo_path = p_photo)
    or exists (select 1 from public.customer_orders where p_photo in (delivery_photo, delivery_signature)) then
    raise exception 'PHOTO_REQUIRED' using errcode = '22023';
  end if;
end;
$$;
revoke all on function public.check_proof(text) from public, anon, authenticated;

create table public.delivery_attempts (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.customer_orders(id) on delete cascade,
  driver_id uuid references public.profiles(id) on delete set null,
  driver_name text,
  reason text not null check (reason in ('no_answer', 'not_home', 'refused', 'no_money', 'wrong_address', 'another_day', 'other')),
  detail text check (length(detail) <= 500),
  photo_path text not null unique,
  created_at timestamptz not null default now(),
  -- Vacío mientras administración no decide qué hacer con el pedido.
  reviewed_at timestamptz
);
create index delivery_attempts_order_idx on public.delivery_attempts (order_id);
create unique index delivery_attempts_open_idx on public.delivery_attempts (order_id) where reviewed_at is null;
alter table public.delivery_attempts enable row level security;
revoke all on public.delivery_attempts from anon, authenticated;
grant select on public.delivery_attempts to authenticated;
create policy "Admins read delivery attempts" on public.delivery_attempts for select to authenticated
  using ((select public.has_admin_role()));

create function public.report_undelivered(p_order uuid, p_reason text, p_detail text, p_photo text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['delivery']);
  perform 1 from public.customer_orders
  where id = p_order and assigned_to = (select auth.uid()) and status = 'packed' for update;
  if not found or exists (select 1 from public.delivery_attempts where order_id = p_order and reviewed_at is null) then
    raise exception 'WRONG_STATUS' using errcode = '22023';
  end if;
  perform public.check_proof(p_photo);
  if p_reason = 'other' and nullif(trim(p_detail), '') is null then
    raise exception 'DETAIL_REQUIRED' using errcode = '22023';
  end if;
  insert into public.delivery_attempts (order_id, driver_id, driver_name, reason, detail, photo_path)
  values (
    p_order, (select auth.uid()), (select full_name from public.profiles where id = (select auth.uid())),
    p_reason, nullif(trim(p_detail), ''), p_photo
  );
  update public.customer_orders set route_position = null where id = p_order;
end;
$$;
revoke all on function public.report_undelivered(uuid, text, text, text) from public, anon;
grant execute on function public.report_undelivered(uuid, text, text, text) to authenticated;

-- Administración vio la prueba y el pedido sale otra vez.
create function public.admin_retry_delivery(p_order uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin']);
  update public.delivery_attempts set reviewed_at = now() where order_id = p_order and reviewed_at is null;
  if not found then
    raise exception 'WRONG_STATUS' using errcode = '22023';
  end if;
  -- Volvió a la tienda: hay que entregárselo otra vez al delivery.
  update public.customer_orders set dispatched_at = null,
    delivery_date = public.next_delivery_day(delivery_province, delivery_municipality, customer_id, public.store_day())
  where id = p_order;
end;
$$;
revoke all on function public.admin_retry_delivery(uuid) from public, anon;
grant execute on function public.admin_retry_delivery(uuid) to authenticated;

-- Entregarlo, anularlo o cancelarlo también cierra el aviso.
create function public.close_delivery_attempt()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.delivery_attempts set reviewed_at = now() where order_id = new.id and reviewed_at is null;
  return null;
end;
$$;
revoke all on function public.close_delivery_attempt() from public, anon, authenticated;
create trigger close_delivery_attempt_after_order
  after update of status on public.customer_orders
  for each row when (old.status = 'packed' and new.status <> 'packed')
  execute function public.close_delivery_attempt();

-- Prefacturas y cambios de un pedido ------------------------------------------------
-- Al confirmar un pedido, o al cambiarlo después, queda aquí un aviso con la prefactura.
-- Lo envía el servidor (app/api/order-notices) por WhatsApp y, con cuenta web, por correo.
create table public.order_notices (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.customer_orders(id) on delete cascade,
  kind text not null check (kind in ('confirmed', 'changed')),
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  attempts integer not null default 0,
  whatsapp_at timestamptz,
  email_at timestamptz,
  -- Ya no queda nada por enviar.
  done_at timestamptz
);
create index order_notices_order_idx on public.order_notices (order_id);
create unique index order_notices_pending_idx on public.order_notices (order_id) where claimed_at is null;
create table public.order_changes (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.customer_orders(id) on delete cascade,
  notice_id uuid references public.order_notices(id) on delete set null,
  variant_id uuid not null references public.inventory_variants(id),
  product_name text not null,
  option_name text not null,
  -- Lo que se agregó o, en negativo, lo que se retiró.
  quantity integer not null check (quantity <> 0),
  reason text check (reason in ('unavailable', 'damaged', 'mistake', 'customer')),
  created_at timestamptz not null default now(),
  created_by_name text,
  check (quantity > 0 or reason is not null)
);
create index order_changes_order_idx on public.order_changes (order_id);
alter table public.order_notices enable row level security;
alter table public.order_changes enable row level security;
revoke all on public.order_notices, public.order_changes from anon, authenticated;
grant select on public.order_notices, public.order_changes to authenticated;
grant select, update on public.order_notices to service_role;
create policy "Staff reads notices" on public.order_notices for select to authenticated
  using ((select public.has_staff_role(array['admin', 'seller', 'packer'])));
create policy "Staff reads changes" on public.order_changes for select to authenticated
  using ((select public.has_staff_role(array['admin', 'seller', 'packer'])));

create function public.add_order_notice(p_order uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  notice uuid;
begin
  -- Si el anterior no ha salido, sirve el mismo: lleva la prefactura como esté al enviarse.
  select id into notice from public.order_notices where order_id = p_order and claimed_at is null;
  if notice is null then
    insert into public.order_notices (order_id, kind)
    values (p_order, case when exists (select 1 from public.order_notices where order_id = p_order) then 'changed' else 'confirmed' end)
    returning id into notice;
  end if;
  return notice;
end;
$$;
revoke all on function public.add_order_notice(uuid) from public, anon, authenticated;

create function public.notice_confirmed_order()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.add_order_notice(new.id);
  return null;
end;
$$;
revoke all on function public.notice_confirmed_order() from public, anon, authenticated;
create trigger notice_after_order_confirmed
  after update of status on public.customer_orders
  for each row when (new.status = 'confirmed' and old.status in ('reserved', 'payment_review', 'payment_rejected'))
  execute function public.notice_confirmed_order();

-- Toma los avisos por enviar, sin que dos envíos agarren el mismo. Los de más de un día
-- ya no se mandan: así, al conectar WhatsApp no salen de golpe todos los viejos.
create function public.claim_order_notices()
returns table (id uuid, order_id uuid, kind text, whatsapp_at timestamptz, email_at timestamptz)
language sql
security definer
set search_path = ''
as $$
  update public.order_notices notice
  set claimed_at = now(), attempts = notice.attempts + 1
  where notice.id in (
    select waiting.id from public.order_notices waiting
    where waiting.done_at is null and waiting.attempts < 5 and waiting.created_at > now() - interval '1 day'
      and (waiting.claimed_at is null or waiting.claimed_at < now() - interval '5 minutes')
    order by waiting.created_at limit 20 for update skip locked
  )
  returning notice.id, notice.order_id, notice.kind, notice.whatsapp_at, notice.email_at;
$$;
revoke all on function public.claim_order_notices() from public, anon, authenticated;
grant execute on function public.claim_order_notices() to service_role;

-- La prefactura que abre el cliente desde su mensaje; al entregarse, su factura.
create function public.order_receipt(p_token uuid)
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
    'units', placed.units, 'discount', placed.discount, 'promotions', placed.promotions, 'delivery_date', placed.delivery_date, 'shipping_cost', placed.shipping_cost, 'total', placed.total,
    'paid', placed.paid + case when placed.delivery_method = 'agency' then placed.transfer_amount else 0 end,
    'items', (
      select jsonb_agg(jsonb_build_object(
        'product_name', item.product_name, 'option_name', item.option_name, 'quantity', item.quantity, 'unit_price', item.unit_price
      ) order by item.product_name, item.option_name)
      from public.customer_order_items item where item.order_id = placed.id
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
    and placed.status in ('confirmed', 'collecting', 'preparing', 'packed', 'shipped', 'received', 'delivered');
$$;
revoke all on function public.order_receipt(uuid) from public;
grant execute on function public.order_receipt(uuid) to anon, authenticated, service_role;

-- Administración cambia un pedido ya confirmado, hasta que está empacado.
-- p_changes: [{"variant_id": "…", "quantity": 3, "reason": "unavailable"}] con la cantidad que debe quedar.
create function public.admin_edit_order(p_order uuid, p_changes jsonb)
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
    update public.customer_orders set total = subtotal - discount + shipping_cost where id = p_order;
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
revoke all on function public.admin_edit_order(uuid, jsonb) from public, anon;
grant execute on function public.admin_edit_order(uuid, jsonb) to authenticated;

-- Cambios y devoluciones -----------------------------------------------------------
-- Se piden hasta 9 días después de recibir la factura. Pedido a tiempo, se puede recoger
-- después. El delivery lo recoge en la próxima entrega de ese cliente.
create table public.order_returns (
  id uuid primary key default gen_random_uuid(),
  number bigint generated always as identity,
  order_id uuid not null references public.customer_orders(id) on delete cascade,
  customer_id uuid not null references public.customers(id) on delete cascade,
  kind text not null check (kind in ('change', 'return')),
  status text not null default 'requested' check (status in ('requested', 'collected', 'received', 'cancelled')),
  source text not null check (source in ('web', 'store')),
  note text check (length(note) <= 500),
  created_at timestamptz not null default now(),
  created_by_name text,
  -- La última vez que el delivery fue y el cliente no lo entregó.
  missed_at timestamptz,
  collected_at timestamptz,
  collected_by uuid references public.profiles(id) on delete set null,
  collected_by_name text,
  received_at timestamptz,
  received_by_name text,
  restocked boolean
);
create index order_returns_customer_idx on public.order_returns (customer_id) where status = 'requested';
create index order_returns_order_idx on public.order_returns (order_id);
create table public.order_return_items (
  return_id uuid not null references public.order_returns(id) on delete cascade,
  variant_id uuid not null references public.inventory_variants(id),
  quantity integer not null check (quantity > 0),
  collected integer check (collected between 0 and quantity),
  primary key (return_id, variant_id)
);
alter table public.order_returns enable row level security;
alter table public.order_return_items enable row level security;
revoke all on public.order_returns, public.order_return_items from anon, authenticated;
grant select on public.order_returns to authenticated;
create policy "Staff counts returns" on public.order_returns for select to authenticated
  using ((select public.has_staff_role(array['admin', 'seller'])));

create function public.return_json(p_return uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', asked.id, 'number', asked.number, 'kind', asked.kind, 'status', asked.status, 'source', asked.source,
    'note', asked.note, 'created_at', asked.created_at, 'created_by_name', asked.created_by_name,
    'missed_at', asked.missed_at, 'collected_at', asked.collected_at, 'collected_by_name', asked.collected_by_name,
    'received_at', asked.received_at, 'restocked', asked.restocked,
    'invoice_number', bought.invoice_number, 'customer_id', asked.customer_id,
    'customer', concat_ws(' ', customer.first_name, customer.last_name), 'phone', customer.phone,
    'items', (
      select jsonb_agg(jsonb_build_object(
        'variant_id', item.variant_id, 'quantity', item.quantity, 'collected', item.collected,
        'product_name', line.product_name, 'option_name', line.option_name, 'unit_price', line.unit_price
      ) order by line.product_name, line.option_name)
      from public.order_return_items item
      join public.customer_order_items line on line.order_id = asked.order_id and line.variant_id = item.variant_id
      where item.return_id = asked.id
    )
  )
  from public.order_returns asked
  join public.customer_orders bought on bought.id = asked.order_id
  join public.customers customer on customer.id = asked.customer_id
  where asked.id = p_return;
$$;
revoke all on function public.return_json(uuid) from public, anon, authenticated;

-- La factura con lo que todavía se puede devolver. El cliente solo ve las suyas.
create function public.returnable_invoice(p_invoice bigint)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'order_id', bought.id, 'invoice_number', bought.invoice_number, 'customer_id', customer.id,
    'customer', concat_ws(' ', customer.first_name, customer.last_name), 'code', customer.code,
    'delivered_at', coalesce(bought.collected_at, bought.resolved_at),
    'until', coalesce(bought.collected_at, bought.resolved_at) + interval '9 days',
    'expired', now() > coalesce(bought.collected_at, bought.resolved_at) + interval '9 days',
    'items', (
      select jsonb_agg(jsonb_build_object(
        'variant_id', line.variant_id, 'product_name', line.product_name, 'option_name', line.option_name,
        'available', line.quantity - coalesce((
          select sum(coalesce(item.collected, item.quantity)) from public.order_return_items item
          join public.order_returns asked on asked.id = item.return_id
          where asked.order_id = bought.id and asked.status <> 'cancelled' and item.variant_id = line.variant_id
        ), 0)
      ) order by line.product_name, line.option_name)
      from public.customer_order_items line where line.order_id = bought.id
    )
  )
  from public.customer_orders bought
  join public.customers customer on customer.id = bought.customer_id
  where bought.invoice_number = p_invoice and bought.status in ('received', 'delivered')
    and ((select public.has_staff_role(array['admin', 'seller'])) or customer.profile_id = (select auth.uid()));
$$;
revoke all on function public.returnable_invoice(bigint) from public, anon;
grant execute on function public.returnable_invoice(bigint) to authenticated;

-- p_items: [{"variant_id": "…", "quantity": 1}]
create function public.request_return(p_invoice bigint, p_kind text, p_items jsonb, p_note text)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  invoice jsonb;
  asked public.order_returns;
begin
  -- Una solicitud a la vez por factura, para no pasarse de lo comprado.
  perform 1 from public.customer_orders where invoice_number = p_invoice for update;
  invoice := public.returnable_invoice(p_invoice);
  if invoice is null then
    raise exception 'INVOICE_NOT_FOUND' using errcode = '22023';
  end if;
  if (invoice ->> 'expired')::boolean then
    raise exception 'RETURN_EXPIRED' using errcode = '22023';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'ITEMS_REQUIRED' using errcode = '22023';
  end if;
  insert into public.order_returns (order_id, customer_id, kind, source, note, created_by_name)
  values (
    (invoice ->> 'order_id')::uuid, (invoice ->> 'customer_id')::uuid, p_kind,
    case when (select public.has_staff_role(array['admin', 'seller'])) then 'store' else 'web' end,
    nullif(trim(p_note), ''), (select full_name from public.profiles where id = (select auth.uid()))
  ) returning * into asked;
  insert into public.order_return_items (return_id, variant_id, quantity)
  select asked.id, item.variant_id, item.quantity
  from jsonb_to_recordset(p_items) as item(variant_id uuid, quantity integer);
  -- Exactamente lo que dice la factura: ni otro artículo ni más cantidad.
  if exists (
    select 1 from public.order_return_items item
    left join jsonb_to_recordset(invoice -> 'items') as line(variant_id uuid, available integer) on line.variant_id = item.variant_id
    where item.return_id = asked.id and item.quantity > coalesce(line.available, 0)
  ) then
    raise exception 'TOO_MANY' using errcode = '22023';
  end if;
  return asked.number;
end;
$$;
revoke all on function public.request_return(bigint, text, jsonb, text) from public, anon;
grant execute on function public.request_return(bigint, text, jsonb, text) to authenticated;

create function public.list_returns(p_customer uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin', 'seller']);
  return (
    select coalesce(jsonb_agg(public.return_json(recent.id) order by recent.number desc), '[]'::jsonb)
    from (
      select id, number from public.order_returns
      where case when p_customer is null then true else customer_id = p_customer and status = 'requested' end
      order by status in ('requested', 'collected') desc, number desc limit 200
    ) recent
  );
end;
$$;
revoke all on function public.list_returns(uuid) from public, anon;
grant execute on function public.list_returns(uuid) to authenticated;

-- Para la web: los cambios que hizo la tienda en sus pedidos, las facturas a tiempo de cambio y lo que ya pidió.
create function public.my_order_extras()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'changes', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'order_id', change.order_id, 'product_name', change.product_name, 'option_name', change.option_name,
        'quantity', change.quantity, 'reason', change.reason
      ) order by change.created_at), '[]'::jsonb)
      from public.order_changes change
      join public.customer_orders placed on placed.id = change.order_id
      where placed.customer_id = customer.id
    ),
    'invoices', (
      select coalesce(jsonb_agg(public.returnable_invoice(bought.invoice_number) order by bought.invoice_number desc), '[]'::jsonb)
      from public.customer_orders bought
      where bought.customer_id = customer.id and bought.status in ('received', 'delivered')
        and now() <= coalesce(bought.collected_at, bought.resolved_at) + interval '9 days'
    ),
    'returns', (
      select coalesce(jsonb_agg(public.return_json(asked.id) order by asked.number desc), '[]'::jsonb)
      from public.order_returns asked where asked.customer_id = customer.id and asked.status <> 'cancelled'
    )
  )
  from public.customers customer where customer.profile_id = (select auth.uid());
$$;
revoke all on function public.my_order_extras() from public, anon;
grant execute on function public.my_order_extras() to authenticated;

create function public.cancel_return(p_return uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin', 'seller']);
  update public.order_returns set status = 'cancelled' where id = p_return and status = 'requested';
  if not found then
    raise exception 'WRONG_STATUS' using errcode = '22023';
  end if;
end;
$$;
revoke all on function public.cancel_return(uuid) from public, anon;
grant execute on function public.cancel_return(uuid) to authenticated;

-- Llegó a la tienda, con el delivery o con el cliente. Vuelve a existencias si está bueno.
create function public.admin_receive_return(p_return uuid, p_restock boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin']);
  update public.order_returns
  set status = 'received', received_at = now(), restocked = p_restock,
      received_by_name = (select full_name from public.profiles where id = (select auth.uid()))
  where id = p_return and status in ('requested', 'collected') and p_restock is not null;
  if not found then
    raise exception 'WRONG_STATUS' using errcode = '22023';
  end if;
  update public.order_return_items set collected = quantity where return_id = p_return and collected is null;
  if p_restock then
    update public.inventory_variants variant set stock = variant.stock + item.collected
    from public.order_return_items item
    where item.return_id = p_return and item.variant_id = variant.id and item.collected > 0;
  end if;
end;
$$;
revoke all on function public.admin_receive_return(uuid, boolean) from public, anon;
grant execute on function public.admin_receive_return(uuid, boolean) to authenticated;

-- Al entregar, el delivery dice cuánto recibió de cada artículo pedido.
-- p_items: [{"return_id": "…", "variant_id": "…", "quantity": 1}]
create function public.collect_returns(p_order uuid, p_items jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  asked record;
begin
  for asked in
    select pending.id from public.order_returns pending
    join public.customer_orders placed on placed.customer_id = pending.customer_id
    where placed.id = p_order and pending.status = 'requested'
    order by pending.id for update of pending
  loop
    if p_items is null or jsonb_typeof(p_items) <> 'array' or exists (
      select 1 from public.order_return_items item
      where item.return_id = asked.id and not exists (
        select 1 from jsonb_to_recordset(p_items) as answer(return_id uuid, variant_id uuid, quantity integer)
        where answer.return_id = asked.id and answer.variant_id = item.variant_id and answer.quantity between 0 and item.quantity
      )
    ) then
      raise exception 'RETURN_PENDING' using errcode = '22023';
    end if;
    if exists (
      select 1 from jsonb_to_recordset(p_items) as answer(return_id uuid, quantity integer)
      where answer.return_id = asked.id and answer.quantity > 0
    ) then
      update public.order_return_items item set collected = answer.quantity
      from jsonb_to_recordset(p_items) as answer(return_id uuid, variant_id uuid, quantity integer)
      where item.return_id = asked.id and answer.return_id = asked.id and answer.variant_id = item.variant_id;
      update public.order_returns
      set status = 'collected', collected_at = now(), collected_by = (select auth.uid()),
          collected_by_name = (select full_name from public.profiles where id = (select auth.uid()))
      where id = asked.id;
    else
      -- No lo tenía a mano: queda para la próxima visita.
      update public.order_returns set missed_at = now() where id = asked.id;
    end if;
  end loop;
end;
$$;
revoke all on function public.collect_returns(uuid, jsonb) from public, anon, authenticated;

-- Entregar ------------------------------------------------------------------------
-- El delivery entrega: lo que no está ya pagado lo recibió en efectivo. Genera la factura.
create function public.deliver_order(p_order uuid, p_photo text default null, p_signature text default null, p_returns jsonb default null)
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
  set status = 'received', resolved_by = (select auth.uid()), collected_at = now(), cash_collected = cash,
      delivery_photo = p_photo, delivery_signature = p_signature,
      transfer_amount = by_transfer,
      payment_method = case when by_transfer = 0 then 'cash' when cash = 0 then 'transfer' else 'mixed' end
  where id = p_order
  returning invoice_number into invoice;
  return invoice;
end;
$$;
revoke all on function public.deliver_order(uuid, text, text, jsonb) from public, anon;
grant execute on function public.deliver_order(uuid, text, text, jsonb) to authenticated;

-- Pantallas del delivery ----------------------------------------------------------
-- Lo que tiene por entregar quien tiene la sesión abierta. Lo entregado sale en su cuadre.
create function public.my_deliveries(p_driver uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  driver uuid := public.route_driver(p_driver);
begin
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', placed.id, 'number', placed.number, 'status', placed.status, 'units', placed.units,
      'total', placed.total, 'paid', placed.paid, 'packages', placed.packages, 'note', placed.note,
      'invoice_number', placed.invoice_number,
      'pending_transfer', (
        select amount from public.customer_order_payments where order_id = placed.id and status = 'submitted'
      ),
      'rejected_reason', (
        select case when last.status = 'rejected' then coalesce(last.reason, '') end
        from public.customer_order_payments last where last.order_id = placed.id
        order by last.created_at desc limit 1
      ),
      'payment_method', placed.payment_method, 'transfer_amount', placed.transfer_amount,
      'route', coalesce(route.name, 'SIN RUTA'),
      'customer', concat_ws(' ', customer.first_name, customer.last_name), 'phone', customer.phone,
      'address', case when placed.delivery_address is not null
        then concat_ws(', ', placed.delivery_address, placed.delivery_sector, placed.delivery_municipality, placed.delivery_province)
        else concat_ws(', ', customer.address, customer.sector, customer.municipality, customer.province) end,
      'token', placed.public_token, 'requested_at', placed.location_requested_at,
      'position', placed.route_position,
      'latitude', case when placed.delivery_address is not null then placed.latitude else customer.latitude end,
      'longitude', case when placed.delivery_address is not null then placed.longitude else customer.longitude end,
      'province', case when placed.delivery_address is not null then placed.delivery_province else customer.province end,
      'municipality', case when placed.delivery_address is not null then placed.delivery_municipality else customer.municipality end,
      'attempt', (
        select jsonb_build_object('reason', failed.reason, 'detail', failed.detail, 'photo_path', failed.photo_path, 'created_at', failed.created_at)
        from public.delivery_attempts failed where failed.order_id = placed.id and failed.reviewed_at is null
      ),
      'fragile', placed.fragile_sheets > 0,
      'attempts', (select count(*) from public.delivery_attempts failed where failed.order_id = placed.id),
      -- Lo que el cliente va a mandar de vuelta.
      'returns', (
        select coalesce(jsonb_agg(public.return_json(asked.id) order by asked.number), '[]'::jsonb)
        from public.order_returns asked where asked.customer_id = customer.id and asked.status = 'requested'
      ),
      'items', (
        select jsonb_agg(jsonb_build_object(
          'variant_id', item.variant_id, 'product_name', item.product_name, 'option_name', item.option_name,
          'quantity', item.quantity, 'unit_price', item.unit_price
        ) order by item.product_name, item.option_name)
        from public.customer_order_items item where item.order_id = placed.id
      )
    ) order by placed.route_position nulls last, route.name nulls last, placed.number), '[]'::jsonb)
    from public.customer_orders placed
    join public.customers customer on customer.id = placed.customer_id
    left join public.delivery_routes route on route.id = case
      when placed.delivery_address is not null then placed.delivery_route_id else customer.route_id end
    where placed.assigned_to = driver
      and placed.status in ('confirmed', 'collecting', 'preparing', 'packed')
  );
end;
$$;
revoke all on function public.my_deliveries(uuid) from public, anon;
grant execute on function public.my_deliveries(uuid) to authenticated;

-- El delivery ve solo lo suyo; administración, el de cualquiera.
create function public.delivery_report(p_driver uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  driver uuid := p_driver;
begin
  perform public.require_order_staff(array['admin', 'delivery']);
  if not (select public.has_admin_role()) then
    driver := (select auth.uid());
  end if;
  return jsonb_build_object(
    'pending', public.settlement_rows(driver, null),
    -- Artículos de clientes que recogió y todavía tiene.
    'returns', (
      select coalesce(jsonb_agg(public.return_json(asked.id) order by asked.number), '[]'::jsonb)
      from public.order_returns asked where asked.collected_by = driver and asked.status = 'collected'
    ),
    'undelivered', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', placed.id, 'number', placed.number, 'customer', concat_ws(' ', customer.first_name, customer.last_name),
        'total', placed.total, 'attempt', (
          select jsonb_build_object('reason', failed.reason, 'detail', failed.detail, 'photo_path', failed.photo_path, 'created_at', failed.created_at)
          from public.delivery_attempts failed where failed.order_id = placed.id order by failed.created_at desc limit 1
        )
      ) order by placed.number), '[]'::jsonb)
      from public.customer_orders placed
      join public.customers customer on customer.id = placed.customer_id
      where placed.assigned_to = driver and placed.status = 'packed'
    ),
    'settlements', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', recent.id, 'number', recent.number, 'created_at', recent.created_at, 'cash', recent.cash,
        'received', recent.received, 'note', recent.note, 'created_by_name', recent.created_by_name,
        'rows', public.settlement_rows(null, recent.id)
      ) order by recent.number desc), '[]'::jsonb)
      from (
        select * from public.delivery_settlements where driver_id = driver order by number desc limit 30
      ) recent
    )
  );
end;
$$;
revoke all on function public.delivery_report(uuid) from public, anon;
grant execute on function public.delivery_report(uuid) to authenticated;

commit;
