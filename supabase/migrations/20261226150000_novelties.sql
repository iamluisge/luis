-- "Nuevo" durante 15 días, "Reservado" cuando lo que queda está en carritos,
-- avisos de disponibilidad, la pestaña Novedades del personal y la retirada de la web
-- de lo que lleva 30 días agotado.
begin;

-- Productos nuevos: 15 días desde que salen por primera vez en la web -----------
alter table public.inventory_products
  add column published_at timestamptz,
  -- Desde cuándo no queda ninguna unidad, ni libre ni apartada.
  add column sold_out_at timestamptz,
  -- Retirado de la web por agotado; vuelve solo cuando entran unidades.
  add column web_hidden_at timestamptz;
update public.inventory_products set published_at = created_at where is_listed;

create or replace function public.set_product_listing()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    -- Si administración lo vuelve a pedir a mano, los 30 días empiezan de nuevo.
    if new.web_wanted and not old.web_wanted then
      new.sold_out_at := null;
      new.web_hidden_at := null;
    end if;
  end if;
  new.is_listed := new.web_wanted and not new.needs_data and new.retail_price is not null and new.web_hidden_at is null;
  if new.is_listed and new.published_at is null then
    new.published_at := now();
  end if;
  return new;
end;
$$;

-- "reserved": sin unidades libres, pero con unidades en carritos o pedidos sin
-- confirmar que todavía pueden volver. El personal ve también lo que no está en la web.
create function public.has_reserved_units(p_variant uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.customer_order_items item
    join public.customer_orders placed on placed.id = item.order_id
    where item.variant_id = p_variant
      and placed.status in ('reserved', 'payment_review', 'payment_rejected')
  );
$$;
revoke all on function public.has_reserved_units(uuid) from public, anon, authenticated;

-- Lo más vendido: 10 unidades o más confirmadas en los últimos 30 días, los diez primeros.
create function public.best_sellers()
returns table (product_id uuid, units bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select variant.product_id, sum(item.quantity) as units
  from public.customer_order_items item
  join public.customer_orders placed on placed.id = item.order_id
  join public.inventory_variants variant on variant.id = item.variant_id
  where placed.status in ('confirmed', 'collecting', 'preparing', 'packed', 'shipped', 'received', 'delivered')
    and placed.confirmed_at > now() - interval '30 days'
  group by variant.product_id
  having sum(item.quantity) >= 10
  order by units desc, variant.product_id
  limit 10;
$$;
revoke all on function public.best_sellers() from public, anon, authenticated;

-- La lista para el personal, con lo que queda de cada uno.
create function public.staff_best_sellers()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin', 'seller']);
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', product.id, 'name', product.name, 'price', product.retail_price, 'units', best.units,
      'stock', (select coalesce(sum(stock), 0) from public.inventory_variants where product_id = product.id)
    ) order by best.units desc, product.name), '[]'::jsonb)
    from public.best_sellers() best
    join public.inventory_products product on product.id = best.product_id
  );
end;
$$;
revoke all on function public.staff_best_sellers() from public, anon;
grant execute on function public.staff_best_sellers() to authenticated;

create function public.product_marks()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'new', (
      select coalesce(jsonb_agg(id), '[]'::jsonb) from public.inventory_products
      where is_listed and published_at > now() - interval '15 days'
    ),
    'reserved', (
      select coalesce(jsonb_agg(variant.id), '[]'::jsonb)
      from public.inventory_variants variant
      join public.inventory_products product on product.id = variant.product_id
      where variant.stock = 0
        and (product.is_listed or (select public.has_staff_role(array['admin', 'seller'])))
        and public.has_reserved_units(variant.id)
    ),
    'hot', (
      select coalesce(jsonb_agg(product.id order by best.units desc), '[]'::jsonb)
      from public.best_sellers() best
      join public.inventory_products product on product.id = best.product_id
      where product.is_listed or (select public.has_staff_role(array['admin', 'seller']))
    ),
    'offers', (
      select coalesce(jsonb_object_agg(id, jsonb_build_object('price', offer_price, 'kind', offer_kind, 'ends_at', offer_ends_at)), '{}'::jsonb)
      from public.inventory_products
      where public.current_offer(offer_price, offer_starts_at, offer_ends_at, now()) is not null
        and (is_listed or (select public.has_staff_role(array['admin', 'seller'])))
    )
  );
$$;
revoke all on function public.product_marks() from public;
grant execute on function public.product_marks() to anon, authenticated;

-- Cada hora: anota lo que se agotó del todo y retira de la web lo que lleva 30 días así.
create function public.hide_sold_out_products()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.inventory_products product
  set sold_out_at = case when state.sold_out then now() end
  from (
    select listed.id, not exists (
      select 1 from public.inventory_variants variant
      where variant.product_id = listed.id and (variant.stock > 0 or public.has_reserved_units(variant.id))
    ) as sold_out
    from public.inventory_products listed where listed.is_listed
  ) state
  where product.id = state.id and state.sold_out <> (product.sold_out_at is not null);
  update public.inventory_products set web_hidden_at = now()
  where is_listed and sold_out_at <= now() - interval '30 days';
end;
$$;
revoke all on function public.hide_sold_out_products() from public, anon, authenticated;
select cron.schedule('winkel-agotados', '20 * * * *', 'select public.hide_sold_out_products()');

-- Novedades del personal --------------------------------------------------------
create table public.staff_messages (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  recipient_name text not null,
  body text check (length(body) between 1 and 1000),
  -- Aviso de disponibilidad: el artículo que volvió y el cliente que lo quería.
  variant_id uuid references public.inventory_variants(id) on delete cascade,
  customer_id uuid references public.customers(id) on delete cascade,
  sender_id uuid references public.profiles(id) on delete set null,
  sender_name text,
  created_at timestamptz not null default now(),
  done_at timestamptz,
  check (body is not null or (variant_id is not null and customer_id is not null))
);
create index staff_messages_pending_idx on public.staff_messages (recipient_id) where done_at is null;
alter table public.staff_messages enable row level security;
revoke all on public.staff_messages from anon, authenticated;
grant select on public.staff_messages to authenticated;
create policy "Staff reads own messages" on public.staff_messages for select to authenticated
  using ((recipient_id = (select auth.uid()) and (select public.has_staff_role(array['admin', 'seller', 'packer', 'delivery'])))
    or (select public.has_admin_role()));

create function public.send_staff_message(p_recipient uuid, p_body text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  insert into public.staff_messages (recipient_id, recipient_name, body, sender_id, sender_name)
  select recipient.id, recipient.full_name, trim(p_body), sender.id, sender.full_name
  from public.profiles recipient, public.profiles sender
  where recipient.id = p_recipient and recipient.role <> 'customer' and sender.id = (select auth.uid());
  if not found then
    raise exception 'INVALID_RECIPIENT' using errcode = '22023';
  end if;
end;
$$;
revoke all on function public.send_staff_message(uuid, text) from public, anon;
grant execute on function public.send_staff_message(uuid, text) to authenticated;

create function public.complete_staff_message(p_message uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.staff_messages set done_at = now()
  where id = p_message and done_at is null
    and (recipient_id = (select auth.uid()) or (select public.has_admin_role()));
end;
$$;
revoke all on function public.complete_staff_message(uuid) from public, anon;
grant execute on function public.complete_staff_message(uuid) to authenticated;

-- "Notificarme" -------------------------------------------------------------------
create table public.stock_alerts (
  id uuid primary key default gen_random_uuid(),
  variant_id uuid not null references public.inventory_variants(id) on delete cascade,
  customer_id uuid not null references public.customers(id) on delete cascade,
  -- Vacío: lo pidió el cliente en la web. Con vendedora: se le avisa a ella.
  seller_id uuid references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  available_at timestamptz,
  emailed_at timestamptz,
  seen_at timestamptz
);
create unique index stock_alerts_pending_idx on public.stock_alerts
  (variant_id, customer_id, coalesce(seller_id, '00000000-0000-0000-0000-000000000000')) where seen_at is null;
alter table public.stock_alerts enable row level security;
revoke all on public.stock_alerts from anon, authenticated;

create function public.request_stock_alert(p_variants uuid[], p_customer uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  buyer public.customers := public.cart_customer(p_customer);
begin
  if not buyer.is_active then
    raise exception 'CUSTOMER_CODE_CANCELLED' using errcode = '23514';
  end if;
  insert into public.stock_alerts (variant_id, customer_id, seller_id)
  select variant.id, buyer.id, case when p_customer is not null then (select auth.uid()) end
  from public.inventory_variants variant
  join public.inventory_products product on product.id = variant.product_id
  where variant.id = any (p_variants) and variant.stock = 0 and (p_customer is not null or product.is_listed)
  limit 200
  on conflict do nothing;
end;
$$;
revoke all on function public.request_stock_alert(uuid[], uuid) from public, anon;
grant execute on function public.request_stock_alert(uuid[], uuid) to authenticated;

create function public.notify_stock_available()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.inventory_products set sold_out_at = null, web_hidden_at = null
  where id = new.product_id and (sold_out_at is not null or web_hidden_at is not null);
  with seller_alerts as (
    update public.stock_alerts set available_at = now(), seen_at = now()
    where variant_id = new.id and seen_at is null and seller_id is not null
    returning seller_id, customer_id
  )
  insert into public.staff_messages (recipient_id, recipient_name, variant_id, customer_id)
  select profile.id, profile.full_name, new.id, seller_alerts.customer_id
  from seller_alerts join public.profiles profile on profile.id = seller_alerts.seller_id;
  update public.stock_alerts set available_at = now()
  where variant_id = new.id and seen_at is null and seller_id is null;
  return null;
end;
$$;
revoke all on function public.notify_stock_available() from public, anon, authenticated;
create trigger notify_when_stock_returns
  after update of stock on public.inventory_variants
  for each row when (old.stock = 0 and new.stock > 0)
  execute function public.notify_stock_available();

-- Los avisos del cliente de la cuenta abierta, con las unidades que hay ahora mismo.
create function public.my_stock_alerts()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', alert.id, 'variant_id', variant.id, 'product_id', product.id, 'product_name', product.name,
    'color', variant.color, 'design', variant.design, 'size', variant.size, 'stock', variant.stock
  ) order by alert.created_at), '[]'::jsonb)
  from public.stock_alerts alert
  join public.customers customer on customer.id = alert.customer_id
  join public.inventory_variants variant on variant.id = alert.variant_id
  join public.inventory_products product on product.id = variant.product_id
  where customer.profile_id = (select auth.uid()) and alert.seller_id is null
    and alert.seen_at is null and product.is_listed;
$$;
revoke all on function public.my_stock_alerts() from public, anon;
grant execute on function public.my_stock_alerts() to authenticated;

create function public.dismiss_stock_alerts(p_alerts uuid[])
returns void
language sql
security definer
set search_path = ''
as $$
  update public.stock_alerts set seen_at = now()
  where id = any (p_alerts) and seen_at is null and seller_id is null
    and customer_id = (select id from public.customers where profile_id = (select auth.uid()));
$$;
revoke all on function public.dismiss_stock_alerts(uuid[]) from public, anon;
grant execute on function public.dismiss_stock_alerts(uuid[]) to authenticated;

commit;
