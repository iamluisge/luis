-- No todos los comprobantes traen número de referencia: ya no hace falta para confirmar
-- un pago. La foto repetida se sigue rechazando, y también la referencia si se pudo leer.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

create or replace function public.admin_review_payment(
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
  if p_approved and public.voucher_reference_key(p_reference) is null and nullif(trim(p_hash), '') is null then
    raise exception 'VOUCHER_UNCHECKED' using errcode = '22023';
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
      reference = case when p_approved then nullif(trim(p_reference), '') else coalesce(nullif(trim(p_reference), ''), reference) end, image_hash = coalesce(p_hash, image_hash),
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

create or replace function public.admin_review_transfer(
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
  if p_approved and public.voucher_reference_key(p_reference) is null and nullif(trim(p_hash), '') is null then
    raise exception 'VOUCHER_UNCHECKED' using errcode = '22023';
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
      reference = case when p_approved then nullif(trim(p_reference), '') else coalesce(nullif(trim(p_reference), ''), reference) end, image_hash = coalesce(p_hash, image_hash),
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

create or replace function public.admin_add_deposit(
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
    if public.voucher_reference_key(p_reference) is null and nullif(trim(p_hash), '') is null then
      raise exception 'VOUCHER_UNCHECKED' using errcode = '22023';
    end if;
    insert into public.customer_order_payments (order_id, amount, credited, voucher_path, status, reference, image_hash, created_by, reviewed_at, reviewed_by)
    values (p_order, round(p_amount, 2) - excess, excess, p_voucher, 'approved', nullif(trim(p_reference), ''), p_hash, (select auth.uid()), now(), (select auth.uid()))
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

create or replace function public.voucher_matches(p_reference text, p_hash text, p_except uuid default null)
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
      'reference', payment.reference, 'same_photo', payment.image_hash = p_hash, 'order_number', placed.number, 'customer_code', customer.code,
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

commit;
