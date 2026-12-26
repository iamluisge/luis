-- Puestos: administrador (todo), vendedora (clientes y apartados), empacador
-- (recolectar y empacar) y delivery (los pedidos que se le asignan).
begin;

-- Cuentas del personal --------------------------------------------------------
alter table public.profiles
  drop constraint profiles_role_check,
  add column document text check (length(document) <= 30);
update public.profiles set role = 'packer' where role = 'employee';
alter table public.profiles add constraint profiles_role_check
  check (role in ('customer', 'packer', 'seller', 'delivery', 'admin'));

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
  if p_role is null or p_role not in ('customer', 'packer', 'seller', 'delivery', 'admin') then
    raise exception 'INVALID_ROLE' using errcode = '22023';
  end if;
  -- Nadie cambia su propio puesto: así siempre queda al menos una administración.
  update public.profiles
  set role = p_role
  where profiles.id = p_account
    and profiles.id <> (select auth.uid())
    and exists (
      select 1 from auth.users u
      where u.id = p_account and u.email_confirmed_at is not null
    );
  if not found then
    raise exception 'ACCOUNT_NOT_ELIGIBLE' using errcode = '22023';
  end if;
end;
$$;

-- Crea la cuenta lista para entrar: correo ya verificado y la contraseña que puso administración.
create function public.admin_create_staff(
  p_name text, p_phone text, p_document text, p_email text, p_password text, p_role text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  account uuid := gen_random_uuid();
  account_email text := lower(trim(p_email));
  account_phone text := public.dominican_phone(p_phone);
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  if p_role is null or p_role not in ('packer', 'seller', 'delivery', 'admin') then
    raise exception 'INVALID_ROLE' using errcode = '22023';
  end if;
  if coalesce(length(trim(p_name)), 0) not between 2 and 100 then
    raise exception 'INVALID_NAME' using errcode = '22023';
  end if;
  if account_phone is null then
    raise exception 'INVALID_PHONE' using errcode = '22023';
  end if;
  if account_email is null or length(account_email) > 254 or account_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' then
    raise exception 'INVALID_EMAIL' using errcode = '22023';
  end if;
  if p_password is null or length(p_password) < 8 or octet_length(p_password) > 72 then
    raise exception 'INVALID_PASSWORD' using errcode = '22023';
  end if;
  if exists (select 1 from auth.users where lower(email) = account_email) then
    raise exception 'EMAIL_TAKEN' using errcode = '22023';
  end if;
  if exists (select 1 from public.profiles where phone_normalized = account_phone) then
    raise exception 'PHONE_TAKEN' using errcode = '22023';
  end if;

  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, recovery_token, email_change, email_change_token_new
  ) values (
    '00000000-0000-0000-0000-000000000000', account, 'authenticated', 'authenticated', account_email,
    extensions.crypt(p_password, extensions.gen_salt('bf', 10)), now(),
    '{"provider": "email", "providers": ["email"]}',
    jsonb_build_object('full_name', trim(p_name), 'phone', account_phone), now(), now(),
    '', '', '', ''
  );
  insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (
    account::text, account,
    jsonb_build_object('sub', account::text, 'email', account_email, 'email_verified', true),
    'email', now(), now(), now()
  );
  -- El perfil lo creó el registro de la cuenta.
  update public.profiles set role = p_role, document = nullif(trim(p_document), '') where id = account;
  return account;
end;
$$;
revoke all on function public.admin_create_staff(text, text, text, text, text, text) from public, anon;
grant execute on function public.admin_create_staff(text, text, text, text, text, text) to authenticated;

-- Cambia la contraseña de alguien del personal y cierra sus sesiones.
create function public.admin_set_staff_password(p_account uuid, p_password text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  if p_password is null or length(p_password) < 8 or octet_length(p_password) > 72 then
    raise exception 'INVALID_PASSWORD' using errcode = '22023';
  end if;
  update auth.users
  set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf', 10)), updated_at = now()
  where id = p_account and id <> (select auth.uid())
    and exists (select 1 from public.profiles where id = p_account and role <> 'customer');
  if not found then
    raise exception 'ACCOUNT_NOT_ELIGIBLE' using errcode = '22023';
  end if;
  delete from auth.sessions where user_id = p_account;
end;
$$;
revoke all on function public.admin_set_staff_password(uuid, text) from public, anon;
grant execute on function public.admin_set_staff_password(uuid, text) to authenticated;

drop function public.admin_list_accounts();
create function public.admin_list_accounts()
returns table (id uuid, full_name text, email text, phone text, document text, role text)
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
    select p.id, p.full_name, u.email::text, p.phone_normalized, p.document, p.role
    from public.profiles p
    join auth.users u on u.id = p.id
    where u.email_confirmed_at is not null
    order by p.role = 'customer', p.full_name;
end;
$$;
revoke all on function public.admin_list_accounts() from public, anon;
grant execute on function public.admin_list_accounts() to authenticated;

-- El empacador solo ve los pedidos por preparar y sus clientes ------------------
create policy "Packers read orders to prepare" on public.customer_orders for select to authenticated
  using (status in ('confirmed', 'collecting', 'preparing', 'packed') and (select public.has_staff_role(array['packer'])));
create policy "Packers read their order items" on public.customer_order_items for select to authenticated
  using ((select public.has_staff_role(array['packer']))
    and exists (select 1 from public.customer_orders placed where placed.id = order_id));
create policy "Packers read their customers" on public.customers for select to authenticated
  using ((select public.has_staff_role(array['packer']))
    and exists (select 1 from public.customer_orders placed where placed.customer_id = customers.id));

-- Volver a apartado -----------------------------------------------------------
-- Para corregir un pedido confirmado, o seguir en la tienda el carrito que el
-- cliente dejó en la web. Conserva su fecha, con al menos 2 días por delante.
create function public.reopen_order(p_order uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  placed public.customer_orders;
begin
  perform public.require_order_staff(array['admin', 'seller']);
  select * into placed from public.customer_orders where id = p_order for update;
  if placed.status is null or placed.status not in ('reserved', 'confirmed') then
    raise exception 'WRONG_STATUS' using errcode = '22023';
  end if;
  if placed.status = 'confirmed' and placed.delivery_method = 'agency' then
    raise exception 'ORDER_PAID' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.customer_orders
    where customer_id = placed.customer_id and status = 'reserved' and id <> p_order
  ) then
    raise exception 'HAS_OPEN_CART' using errcode = '22023';
  end if;
  perform public.take_cart(p_order);
  update public.customer_orders
  set status = 'reserved', saved_at = now(), confirmed_at = null, assigned_to = null, assigned_name = null,
      created_at = greatest(created_at, now() - interval '7 days')
  where id = p_order;
  return placed.customer_id;
end;
$$;
revoke all on function public.reopen_order(uuid) from public, anon;
grant execute on function public.reopen_order(uuid) to authenticated;

-- Cargos y nota del apartado --------------------------------------------------
-- Solo administración cambia el envío o el descuento; vacío vuelve a lo automático.
create function public.admin_set_order_charges(p_order uuid, p_shipping numeric, p_discount numeric)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin']);
  if p_shipping < 0 or p_discount < 0 or p_discount >= (
    select sum(quantity * unit_price) from public.customer_order_items where order_id = p_order
  ) - (select promo_discount from public.customer_orders where id = p_order) then
    raise exception 'INVALID_CHARGE' using errcode = '22023';
  end if;
  perform public.take_cart(p_order);
  update public.customer_orders
  set shipping_override = round(p_shipping, 2), discount_override = round(p_discount, 2)
  where id = p_order and status = 'reserved';
  if not found then
    raise exception 'CART_EXPIRED' using errcode = '22023';
  end if;
  perform public.price_order(p_order);
  if exists (select 1 from public.customer_orders where id = p_order and total < paid) then
    raise exception 'BELOW_DEPOSIT' using errcode = '22023';
  end if;
  return public.cart_json(p_order);
end;
$$;
revoke all on function public.admin_set_order_charges(uuid, numeric, numeric) from public, anon;
grant execute on function public.admin_set_order_charges(uuid, numeric, numeric) to authenticated;

create function public.save_reserved_order(p_order uuid, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin', 'seller']);
  perform public.take_cart(p_order);
  update public.customer_orders set note = nullif(trim(p_note), ''), saved_at = now()
  where id = p_order and status = 'reserved';
  if not found then
    raise exception 'CART_EXPIRED' using errcode = '22023';
  end if;
end;
$$;
revoke all on function public.save_reserved_order(uuid, text) from public, anon;
grant execute on function public.save_reserved_order(uuid, text) to authenticated;

-- Abonos ----------------------------------------------------------------------
-- Solo administración los pone o los quita. No se borran: queda quién lo hizo.
create table public.customer_order_deposits (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.customer_orders(id),
  amount numeric(12, 2) not null check (amount > 0),
  method text not null check (method in ('cash', 'transfer', 'credit')),
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null,
  created_by_name text,
  -- El comprobante, si fue por transferencia.
  payment_id uuid references public.customer_order_payments(id),
  removed_at timestamptz,
  removed_by uuid references public.profiles(id) on delete set null
);
alter table public.customer_credits add foreign key (deposit_id) references public.customer_order_deposits(id);
create index customer_order_deposits_order_idx on public.customer_order_deposits (order_id);
alter table public.customer_order_deposits enable row level security;
revoke all on public.customer_order_deposits from anon, authenticated;
grant select on public.customer_order_deposits to authenticated;
create policy "Staff reads deposits" on public.customer_order_deposits for select to authenticated
  using ((select public.has_staff_role(array['admin', 'seller'])));

create function public.sum_deposits(p_order uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.customer_orders set (paid, credit_applied) = (
    select coalesce(sum(amount), 0), coalesce(sum(amount) filter (where method = 'credit'), 0)
    from public.customer_order_deposits where order_id = p_order and removed_at is null
  ) where id = p_order;
  -- Lo que se cobrará por transferencia nunca pasa de lo que falta.
  update public.customer_orders set transfer_amount = case payment_method
    when 'transfer' then greatest(total - paid, 0)
    when 'mixed' then least(transfer_amount, greatest(total - paid, 0)) else 0 end
  where id = p_order and status <> 'reserved';
$$;
revoke all on function public.sum_deposits(uuid) from public, anon, authenticated;

-- Los abonos por transferencia llevan su comprobante, ya revisado. Si pagó más de lo que
-- debe, lo que sobre queda como saldo a favor del cliente cuando "p_keep_excess".
create function public.admin_add_deposit(
  p_order uuid, p_amount numeric, p_method text, p_voucher text default null, p_reference text default null, p_hash text default null,
  p_keep_excess boolean default false
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  placed public.customer_orders;
  excess numeric;
  new_payment uuid;
  new_deposit uuid;
begin
  perform public.require_order_staff(array['admin']);
  select * into placed from public.customer_orders where id = p_order for update;
  if placed.id is null or not (placed.status = 'reserved'
    or (placed.delivery_method = 'delivery' and placed.status in ('confirmed', 'collecting', 'preparing', 'packed')))
  then
    raise exception 'WRONG_STATUS' using errcode = '22023';
  end if;
  if placed.status = 'reserved' then
    perform public.price_order(p_order);
    select * into placed from public.customer_orders where id = p_order;
  end if;
  excess := greatest(round(p_amount, 2) - (placed.total - placed.paid), 0);
  if p_amount is null or round(p_amount, 2) <= 0 or placed.total <= placed.paid or (excess > 0 and p_keep_excess is not true) then
    raise exception 'INVALID_DEPOSIT' using errcode = '22023';
  end if;
  if p_method = 'transfer' then
    perform public.check_voucher(p_voucher);
    if public.voucher_reference_key(p_reference) is null then
      raise exception 'REFERENCE_REQUIRED' using errcode = '22023';
    end if;
    insert into public.customer_order_payments (order_id, amount, credited, voucher_path, status, reference, image_hash, created_by, reviewed_at, reviewed_by)
    values (p_order, round(p_amount, 2) - excess, excess, p_voucher, 'approved', trim(p_reference), p_hash, (select auth.uid()), now(), (select auth.uid()))
    returning id into new_payment;
  end if;
  insert into public.customer_order_deposits (order_id, amount, method, payment_id, created_by, created_by_name)
  values (p_order, round(p_amount, 2) - excess, p_method, new_payment, (select auth.uid()), (select full_name from public.profiles where id = (select auth.uid())))
  returning id into new_deposit;
  if excess > 0 then
    perform public.add_credit(placed.customer_id, excess, 'excess', p_order, new_deposit);
  end if;
  perform public.sum_deposits(p_order);
end;
$$;
revoke all on function public.admin_add_deposit(uuid, numeric, text, text, text, text, boolean) from public, anon;
grant execute on function public.admin_add_deposit(uuid, numeric, text, text, text, text, boolean) to authenticated;

-- Para corregir un abono mal puesto. Si queda sin abonos, el apartado vuelve a vencer,
-- con al menos 2 días por delante. El saldo a favor que se movió con él se deshace.
create function public.admin_remove_deposit(p_deposit uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  target uuid;
  buyer uuid;
  moved numeric;
begin
  perform public.require_order_staff(array['admin']);
  select placed.id, placed.customer_id into target, buyer
  from public.customer_order_deposits deposit
  join public.customer_orders placed on placed.id = deposit.order_id
  where deposit.id = p_deposit and deposit.removed_at is null
    and placed.status in ('reserved', 'confirmed', 'collecting', 'preparing', 'packed')
    and (placed.status = 'reserved' or placed.delivery_method = 'delivery')
  for update of placed;
  if target is null then
    raise exception 'WRONG_STATUS' using errcode = '22023';
  end if;
  update public.customer_order_deposits set removed_at = now(), removed_by = (select auth.uid())
  where id = p_deposit and removed_at is null;
  select sum(amount) into moved from public.customer_credits where deposit_id = p_deposit;
  if moved <> 0 then
    perform public.add_credit(buyer, -moved, case when moved < 0 then 'returned' else 'removed' end, target, p_deposit);
  end if;
  -- Su comprobante queda libre para ponerlo donde iba.
  update public.customer_order_payments set status = 'rejected', reason = 'Abono quitado'
  where id = (select payment_id from public.customer_order_deposits where id = p_deposit);
  perform public.sum_deposits(target);
  update public.customer_orders set created_at = greatest(created_at, now() - interval '7 days')
  where id = target and status = 'reserved' and paid = 0;
end;
$$;
revoke all on function public.admin_remove_deposit(uuid) from public, anon;
grant execute on function public.admin_remove_deposit(uuid) to authenticated;

-- Delivery --------------------------------------------------------------------
alter table public.customer_orders
  add column assigned_to uuid references public.profiles(id) on delete set null,
  add column assigned_name text;
create index customer_orders_assigned_idx on public.customer_orders (assigned_to) where assigned_to is not null;

-- p_driver vacío quita la asignación.
create function public.assign_orders(p_orders uuid[], p_driver uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  driver_name text;
begin
  perform public.require_order_staff(array['admin']);
  if p_driver is not null then
    select full_name into driver_name from public.profiles where id = p_driver and role = 'delivery';
    if not found then
      raise exception 'INVALID_DRIVER' using errcode = '22023';
    end if;
  end if;
  update public.customer_orders set assigned_to = p_driver, assigned_name = driver_name
  where id = any (p_orders) and delivery_method = 'delivery'
    and status in ('confirmed', 'collecting', 'preparing', 'packed');
end;
$$;
revoke all on function public.assign_orders(uuid[], uuid) from public, anon;
grant execute on function public.assign_orders(uuid[], uuid) to authenticated;

-- El cliente le pagó al delivery por transferencia, todo o una parte: sube el comprobante
-- y administración lo confirma antes de entregar.
create function public.submit_delivery_transfer(p_order uuid, p_amount numeric, p_voucher text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  due numeric;
begin
  perform public.require_order_staff(array['delivery']);
  select total - paid into due from public.customer_orders
  where id = p_order and assigned_to = (select auth.uid()) and status = 'packed' for update;
  if not found or exists (select 1 from public.customer_order_payments where order_id = p_order and status = 'submitted') then
    raise exception 'WRONG_STATUS' using errcode = '22023';
  end if;
  if p_amount is null or round(p_amount, 2) <= 0 or round(p_amount, 2) > due then
    raise exception 'INVALID_TRANSFER' using errcode = '22023';
  end if;
  perform public.check_voucher(p_voucher);
  insert into public.customer_order_payments (order_id, amount, voucher_path, created_by)
  values (p_order, round(p_amount, 2), p_voucher, (select auth.uid()));
end;
$$;
revoke all on function public.submit_delivery_transfer(uuid, numeric, text) from public, anon;
grant execute on function public.submit_delivery_transfer(uuid, numeric, text) to authenticated;

-- Confirmado, cuenta como pagado: el delivery ya no lo cobra ni lo debe en su cuadre.
-- Vale lo que dice el comprobante; lo que pase de la deuda queda como saldo a favor.
create function public.admin_review_transfer(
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
  payment public.customer_order_payments;
  received numeric;
  used numeric;
  excess numeric;
  new_deposit uuid;
begin
  perform public.require_order_staff(array['admin']);
  select * into placed from public.customer_orders where id = p_order for update;
  select * into payment from public.customer_order_payments where order_id = p_order and status = 'submitted';
  if placed.status is distinct from 'packed' or payment.id is null or p_approved is null then
    raise exception 'WRONG_STATUS' using errcode = '22023';
  end if;
  if p_approved and public.voucher_reference_key(p_reference) is null then
    raise exception 'REFERENCE_REQUIRED' using errcode = '22023';
  end if;
  received := round(coalesce(p_received, payment.amount), 2);
  used := least(received, placed.total - placed.paid);
  excess := case when p_keep_excess then received - used else 0 end;
  if p_approved and used <= 0 then
    raise exception 'INVALID_DEPOSIT' using errcode = '22023';
  end if;
  update public.customer_order_payments
  set amount = case when p_approved then used else amount end, credited = case when p_approved then excess else 0 end,
      status = case when p_approved then 'approved' else 'rejected' end,
      reference = coalesce(nullif(trim(p_reference), ''), reference), image_hash = coalesce(p_hash, image_hash),
      reason = case when not p_approved then nullif(trim(p_reason), '') end,
      reviewed_at = now(), reviewed_by = (select auth.uid())
  where id = payment.id;
  if p_approved then
    insert into public.customer_order_deposits (order_id, amount, method, payment_id, created_by, created_by_name)
    values (p_order, used, 'transfer', payment.id, (select auth.uid()), (select full_name from public.profiles where id = (select auth.uid())))
    returning id into new_deposit;
    if excess > 0 then
      perform public.add_credit(placed.customer_id, excess, 'excess', p_order, new_deposit);
    end if;
    perform public.sum_deposits(p_order);
  end if;
end;
$$;
revoke all on function public.admin_review_transfer(uuid, boolean, text, text, text, numeric, boolean) from public, anon;
grant execute on function public.admin_review_transfer(uuid, boolean, text, text, text, numeric, boolean) to authenticated;

-- Cuadre del delivery ---------------------------------------------------------
create table public.delivery_settlements (
  id uuid primary key default gen_random_uuid(),
  number bigint generated always as identity,
  driver_id uuid references public.profiles(id) on delete set null,
  driver_name text not null,
  cash numeric(12, 2) not null,
  received numeric(12, 2) not null check (received >= 0),
  note text check (length(note) <= 500),
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null,
  created_by_name text
);
alter table public.delivery_settlements enable row level security;
revoke all on public.delivery_settlements from anon, authenticated;
alter table public.customer_orders
  add column collected_at timestamptz,
  add column cash_collected numeric(12, 2) check (cash_collected >= 0),
  add column settlement_id uuid references public.delivery_settlements(id);

-- Las facturas de un cuadre, o las que el delivery todavía no ha entregado a la tienda.
create function public.settlement_rows(p_driver uuid, p_settlement uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', placed.id, 'number', placed.number, 'invoice_number', placed.invoice_number,
    'collected_at', placed.collected_at, 'customer', concat_ws(' ', customer.first_name, customer.last_name),
    'payment_method', placed.payment_method, 'cash', placed.cash_collected, 'transfer', placed.transfer_amount,
    'deposit', placed.paid - placed.transfer_amount, 'total', placed.total
  ) order by placed.collected_at), '[]'::jsonb)
  from public.customer_orders placed
  join public.customers customer on customer.id = placed.customer_id
  where placed.collected_at is not null and placed.status in ('received', 'delivered')
    and case when p_settlement is not null then placed.settlement_id = p_settlement
      else placed.settlement_id is null and placed.assigned_to = p_driver end;
$$;
revoke all on function public.settlement_rows(uuid, uuid) from public, anon, authenticated;

-- Administración recibe el dinero: cierra el cuadre y sus pedidos quedan facturados.
create function public.admin_close_settlement(p_driver uuid, p_orders uuid[], p_received numeric, p_note text)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  settled public.delivery_settlements;
  expected numeric;
  found_orders integer;
begin
  perform public.require_order_staff(array['admin']);
  perform 1 from public.customer_orders where id = any (p_orders) order by id for update;
  select count(*), sum(cash_collected) into found_orders, expected from public.customer_orders
  where id = any (p_orders) and assigned_to = p_driver and settlement_id is null
    and collected_at is not null and status in ('received', 'delivered');
  if found_orders = 0 or found_orders is distinct from cardinality(p_orders) then
    raise exception 'WRONG_STATUS' using errcode = '22023';
  end if;
  insert into public.delivery_settlements (driver_id, driver_name, cash, received, note, created_by, created_by_name)
  values (
    p_driver, (select full_name from public.profiles where id = p_driver), expected, round(p_received, 2), nullif(trim(p_note), ''),
    (select auth.uid()), (select full_name from public.profiles where id = (select auth.uid()))
  ) returning * into settled;
  update public.customer_orders set settlement_id = settled.id, status = 'delivered' where id = any (p_orders);
  return settled.number;
end;
$$;
revoke all on function public.admin_close_settlement(uuid, uuid[], numeric, text) from public, anon;
grant execute on function public.admin_close_settlement(uuid, uuid[], numeric, text) to authenticated;

-- Pagos de clientes -----------------------------------------------------------
-- Todo el dinero que entra, de la web y de la tienda: comprobantes, abonos en efectivo y
-- lo cobrado al entregar. "pending" son los comprobantes que administración debe revisar.
create function public.admin_payments(p_state text, p_source text default null, p_search text default null, p_limit integer default 50)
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
    with every_payment as (
      select payment.id, payment.order_id, 'voucher' as kind, payment.amount, payment.credited, payment.created_at,
        case when payment.status = 'approved' then 'approved'
          when payment.status = 'submitted' and placed.status in ('payment_review', 'packed') then 'pending'
          else 'rejected' end as state,
        case when payment.status = 'submitted' then 'El pedido se cerró sin revisar este pago' else payment.reason end as reason,
        payment.reference, payment.image_hash, payment.reading, payment.voucher_path,
        uploader.full_name as uploaded_by, coalesce(uploader.role, 'customer') as uploaded_role,
        payment.reviewed_at, reviewer.full_name as reviewed_by, null::boolean as settled
      from public.customer_order_payments payment
      join public.customer_orders placed on placed.id = payment.order_id
      left join public.profiles uploader on uploader.id = payment.created_by
      left join public.profiles reviewer on reviewer.id = payment.reviewed_by
      union all
      select deposit.id, deposit.order_id, 'cash_deposit',
        deposit.amount, coalesce((select sum(amount) from public.customer_credits where deposit_id = deposit.id), 0), deposit.created_at,
        'approved', null, null, null, null, null, deposit.created_by_name, 'admin', deposit.created_at, deposit.created_by_name, null
      from public.customer_order_deposits deposit
      where deposit.method = 'cash' and deposit.removed_at is null
      union all
      -- Al entregar: lo cobró el delivery (hasta su cuadre lo tiene él) o la tienda.
      select placed.id, placed.id, case when placed.collected_at is not null then 'delivery_cash' else 'store_cash' end,
        coalesce(placed.cash_collected, placed.total - placed.paid), 0, coalesce(placed.collected_at, placed.resolved_at),
        'approved', null, null, null, null, null, placed.assigned_name, 'delivery', null, null, placed.settlement_id is not null
      from public.customer_orders placed
      where placed.status in ('received', 'delivered') and placed.delivery_method is distinct from 'agency'
        and coalesce(placed.cash_collected, placed.total - placed.paid) > 0
    ), found as (
      select payment.*, placed.number, placed.source, placed.status as order_status, placed.total, placed.paid,
        customer.code, concat_ws(' ', customer.first_name, customer.last_name) as customer, customer.first_name, customer.phone
      from every_payment payment
      join public.customer_orders placed on placed.id = payment.order_id
      join public.customers customer on customer.id = placed.customer_id
      where payment.state = p_state and (p_source is null or placed.source = p_source)
        and (term = '' or placed.number::text = term or position(term in lower(concat_ws(' ', customer.first_name, customer.last_name, customer.code, payment.reference))) > 0)
    )
    select jsonb_build_object(
      'count', (select count(*) from found), 'amount', (select coalesce(sum(amount + credited), 0) from found),
      'rows', coalesce((
        select jsonb_agg(to_jsonb(shown)) from (
          -- Por confirmar, primero el que más lleva esperando.
          select * from found
          order by case when p_state = 'pending' then created_at end, created_at desc, id
          limit least(greatest(p_limit, 1), 1000)
        ) shown
      ), '[]'::jsonb)
    )
  );
end;
$$;
revoke all on function public.admin_payments(text, text, text, integer) from public, anon;
grant execute on function public.admin_payments(text, text, text, integer) to authenticated;

-- Quién tiene saldo a favor, con sus movimientos. Buscando sale cualquier cliente.
create function public.admin_credits(p_search text default null)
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
        public.credit_balance(customer.id) as balance,
        (select coalesce(jsonb_agg(jsonb_build_object(
            'id', moved.id, 'amount', moved.amount, 'kind', moved.kind, 'note', moved.note, 'created_at', moved.created_at,
            'created_by_name', moved.created_by_name, 'order_number', placed.number
          ) order by moved.created_at desc), '[]'::jsonb)
          from public.customer_credits moved
          left join public.customer_orders placed on placed.id = moved.order_id
          where moved.customer_id = customer.id) as movements
      from public.customers customer
      where case when term = '' then public.credit_balance(customer.id) > 0 and customer.id in (select customer_id from public.customer_credits)
        else position(term in lower(concat_ws(' ', customer.first_name, customer.last_name, customer.code, customer.phone))) > 0 end
      order by balance desc, customer
      limit case when term = '' then 500 else 20 end
    ) shown
  );
end;
$$;
revoke all on function public.admin_credits(text) from public, anon;
grant execute on function public.admin_credits(text) to authenticated;

-- A mano: poner saldo (por ejemplo, una devolución) o quitarlo porque se le devolvió el dinero.
create function public.admin_adjust_credit(p_customer uuid, p_amount numeric, p_note text)
returns numeric
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin']);
  if p_amount is null or round(p_amount, 2) = 0 or coalesce(length(trim(p_note)), 0) not between 3 and 300
    or not exists (select 1 from public.customers where id = p_customer)
  then
    raise exception 'INVALID_CREDIT' using errcode = '22023';
  end if;
  perform public.add_credit(p_customer, p_amount, 'adjusted', null, null, p_note);
  return public.credit_balance(p_customer);
end;
$$;
revoke all on function public.admin_adjust_credit(uuid, numeric, text) from public, anon;
grant execute on function public.admin_adjust_credit(uuid, numeric, text) to authenticated;

commit;
