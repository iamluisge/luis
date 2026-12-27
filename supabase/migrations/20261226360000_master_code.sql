-- Winkel: código máster. Con él, la empacadora termina un pedido sin pasar los artículos por el lector,
-- y la vendedora cambia el costo de envío de un apartado. Se pide cada vez y vale para ese solo cambio.
-- Y el administrador principal puede revocar una factura ya cobrada.
-- Va después de 20261226340000_four_marks.sql. Se puede repetir sin problema: no cambia el código.
begin;

-- Solo lo lee el administrador principal, con "owner_master_code".
create table if not exists public.master_code (
  id boolean primary key default true check (id),
  code text not null check (code ~ '^[0-9]{6,10}$'),
  changed_at timestamptz not null default now()
);
alter table public.master_code enable row level security;
revoke all on public.master_code from anon, authenticated, service_role;

create or replace function public.random_master_code()
returns text
language sql
volatile
set search_path = ''
as $$
  select lpad((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint % 1000000)::text, 6, '0');
$$;
revoke all on function public.random_master_code() from public, anon, authenticated;
insert into public.master_code (code) values (public.random_master_code()) on conflict do nothing;

-- Quién lo usó y en qué pedido, y también los intentos fallidos.
create table if not exists public.master_code_uses (
  id bigint generated always as identity primary key,
  user_id uuid references public.profiles(id) on delete set null,
  user_name text,
  action text not null check (action in ('pack', 'shipping')),
  order_id uuid references public.customer_orders(id) on delete set null,
  order_number bigint,
  worked boolean not null,
  detail text,
  created_at timestamptz not null default clock_timestamp()
);
create index if not exists master_code_uses_user_idx on public.master_code_uses (user_id, created_at desc);
alter table public.master_code_uses enable row level security;
revoke all on public.master_code_uses from anon, authenticated, service_role;

-- 'ok', 'wrong' o 'blocked'. No lanza un error con el código malo: desharía la anotación del intento.
create or replace function public.use_master_code(p_code text, p_action text, p_order uuid, p_detail text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  who public.profiles;
  worked boolean;
begin
  -- De uno en uno: varios intentos a la vez no se saltan el límite.
  select * into who from public.profiles where id = (select auth.uid()) for update;
  if (
    select count(*) from public.master_code_uses
    where user_id = who.id and not master_code_uses.worked and created_at > now() - interval '15 minutes'
  ) >= 5 then
    return 'blocked';
  end if;
  worked := exists (select 1 from public.master_code where code = trim(p_code));
  insert into public.master_code_uses (user_id, user_name, action, order_id, order_number, worked, detail)
  values (who.id, who.full_name, p_action, p_order, (select number from public.customer_orders where id = p_order), worked, case when worked then p_detail end);
  return case when worked then 'ok' else 'wrong' end;
end;
$$;
revoke all on function public.use_master_code(text, text, uuid, text) from public, anon, authenticated;

create or replace function public.require_owner()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.profiles where id = (select auth.uid()) and is_owner) then
    raise exception 'OWNER_REQUIRED' using errcode = '42501';
  end if;
end;
$$;
revoke all on function public.require_owner() from public, anon, authenticated;

create or replace function public.owner_master_code()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.require_owner();
  return (
    select jsonb_build_object('code', secret.code, 'changed_at', secret.changed_at, 'uses', (
      select coalesce(jsonb_agg(to_jsonb(recent) order by recent.id desc), '[]'::jsonb) from (
        select id, user_name, action, order_number, worked, detail, created_at
        from public.master_code_uses order by id desc limit 50
      ) recent
    ), 'revoked', (
      select coalesce(jsonb_agg(to_jsonb(past) order by past.id desc), '[]'::jsonb) from (
        select id, order_number, invoice_number, result, reason, cash, settlement_number, created_at
        from public.invoice_revocations order by id desc limit 50
      ) past
    )) from public.master_code secret
  );
end;
$$;
revoke all on function public.owner_master_code() from public, anon;
grant execute on function public.owner_master_code() to authenticated;

-- Sin código, pone uno al azar.
create or replace function public.owner_change_master_code(p_code text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  next_code text := coalesce(nullif(trim(p_code), ''), public.random_master_code());
begin
  perform public.require_owner();
  if next_code !~ '^[0-9]{6,10}$' then
    raise exception 'INVALID_CODE' using errcode = '22023';
  end if;
  update public.master_code set code = next_code, changed_at = now() where id;
end;
$$;
revoke all on function public.owner_change_master_code(text) from public, anon;
grant execute on function public.owner_change_master_code(text) to authenticated;

-- Da por pasados todos los artículos. Después sigue lo de siempre: paquetes, hojas de embalaje y frágiles.
create or replace function public.complete_with_master_code(p_order uuid, p_code text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  missing integer;
  result text;
begin
  perform public.require_order_staff(array['admin', 'packer']);
  perform 1 from public.customer_orders where id = p_order and status = 'preparing' for update;
  if not found then
    raise exception 'WRONG_STATUS' using errcode = '22023';
  end if;
  select coalesce(sum(quantity - scanned), 0) into missing from public.customer_order_items where order_id = p_order;
  result := public.use_master_code(p_code, 'pack', p_order, 'Sin pasar ' || missing || case missing when 1 then ' unidad' else ' unidades' end);
  if result = 'ok' then
    update public.customer_order_items set scanned = quantity where order_id = p_order;
  end if;
  return result;
end;
$$;
revoke all on function public.complete_with_master_code(uuid, text) from public, anon;
grant execute on function public.complete_with_master_code(uuid, text) to authenticated;

-- El costo de envío de un apartado; nulo vuelve a la tarifa de su zona.
create or replace function public.set_shipping_with_master_code(p_order uuid, p_shipping numeric, p_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  previous numeric;
  result text;
begin
  perform public.require_order_staff(array['admin', 'seller']);
  if p_shipping < 0 or p_shipping > 100000 then
    raise exception 'INVALID_CHARGE' using errcode = '22023';
  end if;
  select shipping_cost into previous from public.customer_orders where id = p_order and status = 'reserved' for update;
  if not found then
    raise exception 'CART_EXPIRED' using errcode = '22023';
  end if;
  result := public.use_master_code(p_code, 'shipping', p_order,
    'Envío de RD$' || trim(to_char(previous, 'FM999,990.00')) || ' a ' || coalesce('RD$' || trim(to_char(p_shipping, 'FM999,990.00')), 'la tarifa de su zona'));
  if result <> 'ok' then
    return jsonb_build_object('result', result);
  end if;
  perform public.take_cart(p_order);
  update public.customer_orders set shipping_override = round(p_shipping, 2) where id = p_order;
  perform public.price_order(p_order);
  if exists (select 1 from public.customer_orders where id = p_order and total < paid) then
    raise exception 'BELOW_DEPOSIT' using errcode = '22023';
  end if;
  return jsonb_build_object('result', result, 'cart', public.cart_json(p_order));
end;
$$;
revoke all on function public.set_shipping_with_master_code(uuid, numeric, text) from public, anon;
grant execute on function public.set_shipping_with_master_code(uuid, numeric, text) to authenticated;

-- Revocar una factura -----------------------------------------------------------
create table if not exists public.invoice_revocations (
  id bigint generated always as identity primary key,
  order_id uuid references public.customer_orders(id) on delete set null,
  order_number bigint not null,
  invoice_number bigint not null,
  result text not null check (result in ('packed', 'voided', 'cancelled')),
  reason text not null check (length(reason) between 3 and 300),
  -- Lo que se había cobrado, y la foto y la firma de aquella entrega.
  cash numeric(12, 2) not null default 0,
  driver_name text,
  settlement_number bigint,
  proof jsonb,
  user_name text,
  created_at timestamptz not null default now()
);
alter table public.invoice_revocations enable row level security;
revoke all on public.invoice_revocations from anon, authenticated, service_role;

-- Un pedido que vuelve a Empacado conserva sus hojas ya impresas: los códigos no cambian.
create or replace function public.sync_order_packages()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'packed' and old.status not in ('packed', 'shipped', 'received', 'delivered') then
    delete from public.order_packages where order_id = new.id;
    insert into public.order_packages (order_id, position)
    select new.id, place from generate_series(1, new.packages) place order by place;
  elsif new.status = 'preparing' and old.status = 'packed' then
    delete from public.order_packages where order_id = new.id;
  elsif new.assigned_to is distinct from old.assigned_to or (new.dispatched_at is null and old.dispatched_at is not null) then
    update public.order_packages set scanned_at = null, scanned_by = null where order_id = new.id;
  end if;
  return null;
end;
$$;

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
  -- Lo ya entregado y cobrado solo lo revoca el administrador principal, con "owner_revoke_invoice".
  if p_status in ('voided', 'cancelled') and current_status = 'received' then
    raise exception 'OWNER_REQUIRED' using errcode = '42501';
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

-- Solo el administrador principal. 'packed' lo deja listo para cobrarse otra vez; 'voided' y 'cancelled'
-- lo cierran y devuelven la mercancía a las existencias, y el segundo cuenta como falta del cliente.
create or replace function public.owner_revoke_invoice(p_order uuid, p_result text, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  placed public.customer_orders;
  settled bigint;
  cash numeric;
  other numeric;
begin
  perform public.require_owner();
  select * into placed from public.customer_orders where id = p_order for update;
  if placed.id is null or placed.status not in ('received', 'delivered') or placed.invoice_number is null
    or p_result is null or p_result not in ('packed', 'voided', 'cancelled')
  then
    raise exception 'WRONG_STATUS' using errcode = '22023';
  end if;
  if coalesce(length(trim(p_reason)), 0) not between 3 and 300 then
    raise exception 'REASON_REQUIRED' using errcode = '22023';
  end if;
  -- Lo devuelto ya volvió a las existencias o viene en camino: se contaría dos veces.
  if exists (select 1 from public.order_returns where order_id = p_order and status <> 'cancelled') then
    raise exception 'HAS_RETURNS' using errcode = '22023';
  end if;
  select number into settled from public.delivery_settlements where id = placed.settlement_id;
  -- En efectivo al entregarlo, y aparte lo que pagó antes o por transferencia. El saldo a favor vuelve solo.
  cash := case when placed.delivery_method = 'agency' then 0 else coalesce(placed.cash_collected, greatest(placed.total - placed.paid, 0)) end;
  other := case when placed.delivery_method = 'agency' then placed.transfer_amount else 0 end + placed.paid - placed.credit_applied;
  insert into public.invoice_revocations (order_id, order_number, invoice_number, result, reason, cash, driver_name, settlement_number, proof, user_name)
  values (p_order, placed.number, placed.invoice_number, p_result, trim(p_reason), cash, placed.assigned_name, settled,
    jsonb_strip_nulls(jsonb_build_object('photo', placed.delivery_photo, 'signature', placed.delivery_signature, 'collected_at', placed.collected_at)),
    (select full_name from public.profiles where id = (select auth.uid())));
  if p_result = 'packed' then
    -- La próxima entrega lleva otro número de factura: este queda revocado.
    update public.customer_orders
    set status = case when delivery_method = 'agency' and shipping_info is not null then 'shipped' else 'packed' end,
        invoice_number = null, resolved_by = null, collected_at = null, cash_collected = null, settlement_id = null,
        delivery_photo = null, delivery_signature = null,
        payment_method = case when delivery_method = 'agency' then payment_method else 'cash' end,
        transfer_amount = case when delivery_method = 'agency' then transfer_amount else 0 end
    where id = p_order;
  else
    update public.customer_orders set resolved_by = (select auth.uid()) where id = p_order;
    perform public.release_order(p_order, p_result);
  end if;
  return jsonb_build_object('cash', cash, 'other', other, 'settlement', settled);
end;
$$;
revoke all on function public.owner_revoke_invoice(uuid, text, text) from public, anon;
grant execute on function public.owner_revoke_invoice(uuid, text, text) to authenticated;

commit;
select 'LISTO: código máster instalado. Lo ves en Configuración > Código máster' as resultado;
