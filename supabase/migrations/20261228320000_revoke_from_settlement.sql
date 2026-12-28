-- Winkel: cualquier administrador revoca, desde el cuadre, una factura que el delivery cobró por error.
-- Sale del cuadre y el delivery tiene que decir qué pasó con ese pedido antes de cerrar.
-- Anular o cancelar el pedido, o revocar algo de un cuadre cerrado, sigue siendo solo del administrador principal.
-- Va después de 20261228310000_delivery_deposits.sql. Se puede repetir sin problema.
begin;

create or replace function public.revoke_invoice(p_order uuid, p_result text, p_reason text)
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
        invoice_number = null, resolved_by = null, collected_at = null, cash_collected = null, cash_given = null, settlement_id = null,
        delivery_photo = null, delivery_signature = null, deferred_at = null,
        payment_method = case when delivery_method = 'agency' then payment_method else 'cash' end,
        transfer_amount = case when delivery_method = 'agency' then transfer_amount else 0 end
    where id = p_order;
    if placed.delivery_method = 'delivery' and placed.dispatched_at is not null then
      insert into public.staff_messages (recipient_id, recipient_name, body, sender_name)
      select driver.id, driver.full_name, format('Se revocó la factura del pedido N.º %s de %s: %s. Entra a Mis entregas y marca qué pasó con ese pedido.',
        placed.number, (select concat_ws(' ', first_name, last_name) from public.customers where id = placed.customer_id), rtrim(trim(p_reason), '.')), 'Winkel'
      from public.profiles driver where driver.id = placed.assigned_to;
    end if;
  else
    update public.customer_orders set resolved_by = (select auth.uid()) where id = p_order;
    perform public.release_order(p_order, p_result);
  end if;
  return jsonb_build_object('cash', cash, 'other', other, 'settlement', settled);
end;
$$;
revoke all on function public.revoke_invoice(uuid, text, text) from public, anon, authenticated;

create or replace function public.owner_revoke_invoice(p_order uuid, p_result text, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_owner();
  return public.revoke_invoice(p_order, p_result, p_reason);
end;
$$;
revoke all on function public.owner_revoke_invoice(uuid, text, text) from public, anon;
grant execute on function public.owner_revoke_invoice(uuid, text, text) to authenticated;

-- Solo lo que cobró un delivery y todavía no se ha cuadrado.
create or replace function public.admin_revoke_collection(p_order uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin']);
  perform 1 from public.customer_orders where id = p_order and delivery_method = 'delivery' and assigned_to is not null
    and collected_at is not null and settlement_id is null and status in ('received', 'delivered') for update;
  if not found then
    raise exception 'WRONG_STATUS' using errcode = '22023';
  end if;
  return public.revoke_invoice(p_order, 'packed', p_reason);
end;
$$;
revoke all on function public.admin_revoke_collection(uuid, text) from public, anon;
grant execute on function public.admin_revoke_collection(uuid, text) to authenticated;

-- Los revocados que el delivery todavía no ha explicado: ni no entregado, ni al retorno, ni cobrado otra vez.
create or replace function public.revoked_collections(p_driver uuid default null)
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
  return (
    select coalesce(jsonb_agg(jsonb_build_object('order_id', placed.id, 'number', placed.number, 'reason', last.reason, 'cash', last.cash, 'invoice_number', last.invoice_number, 'created_at', last.created_at) order by last.created_at), '[]'::jsonb)
    from public.customer_orders placed
    cross join lateral (
      select * from public.invoice_revocations gone where gone.order_id = placed.id order by gone.id desc limit 1
    ) last
    where placed.assigned_to = driver and placed.status = 'packed' and placed.dispatched_at < last.created_at and placed.deferred_at is null
      and not exists (select 1 from public.delivery_attempts failed where failed.order_id = placed.id and failed.reviewed_at is null)
  );
end;
$$;
revoke all on function public.revoked_collections(uuid) from public, anon;
grant execute on function public.revoked_collections(uuid) to authenticated;

commit;
notify pgrst, 'reload schema';
select 'LISTO: ya se pueden revocar facturas desde el cuadre del delivery' as resultado;
