-- Winkel: historial de cada pedido, solo para el personal, y apartados abiertos a todas las vendedoras.
-- La base de datos anota sola quién hizo cada movimiento y a qué hora. Nadie lo puede cambiar ni borrar desde la página.
-- Va después de 20261226450000_delete_supplier.sql. Se puede repetir sin problema.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

create table if not exists public.order_history (
  id bigint generated always as identity primary key,
  order_id uuid not null references public.customer_orders(id) on delete cascade,
  at timestamptz not null default now(),
  actor_id uuid,
  -- El nombre de ese momento: sigue ahí aunque el empleado se elimine.
  actor text,
  actor_kind text not null check (actor_kind in ('staff', 'customer', 'winky', 'system')),
  event text not null,
  detail jsonb not null default '{}'::jsonb
);
create index if not exists order_history_order_idx on public.order_history (order_id, id);
alter table public.order_history enable row level security;
-- Se lee solo con "order_history", que pide ser del personal.
revoke all on public.order_history from public, anon, authenticated, service_role;

create or replace function public.note_order(p_order uuid, p_event text, p_detail jsonb default '{}'::jsonb, p_system boolean default false)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  who public.profiles;
  claim text := (select auth.jwt() ->> 'role');
  kind text;
begin
  -- Al borrarse un apartado vacío se va también su historial.
  if not exists (select 1 from public.customer_orders where id = p_order) then
    return;
  end if;
  select * into who from public.profiles where id = (select auth.uid());
  kind := case
    when p_system then 'system'
    when who.role in ('admin', 'employee', 'seller', 'packer', 'delivery') then 'staff'
    when who.id is not null or claim = 'anon' then 'customer'
    -- Winky entra con la clave del servidor.
    when claim = 'service_role' then 'winky'
    else 'system' end;
  insert into public.order_history (order_id, actor_id, actor, actor_kind, event, detail)
  values (p_order, case when kind in ('staff', 'customer') then who.id end, case when kind = 'staff' then who.full_name end, kind, p_event, jsonb_strip_nulls(p_detail));
exception when others then
  -- Una venta no se detiene porque falle el historial.
  raise warning 'order_history: %', sqlerrm;
end;
$$;
revoke all on function public.note_order(uuid, text, jsonb, boolean) from public, anon, authenticated;

create or replace function public.history_of_order()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform public.note_order(new.id, 'created', jsonb_build_object('source', new.source));
    return null;
  end if;
  if new.status <> old.status then
    perform public.note_order(new.id, 'status', jsonb_build_object(
      'from', old.status, 'to', new.status,
      'packages', case when new.status = 'packed' and old.status = 'preparing' then new.packages end,
      'reason', case when new.status = 'payment_rejected' then new.payment_reason end,
      'invoice', case when new.invoice_number is distinct from old.invoice_number then new.invoice_number end,
      'cash', case when new.status = 'received' then new.cash_collected end,
      'info', case when new.status = 'shipped' then new.shipping_info end
    ), new.status in ('expired', 'voided') and new.resolved_by is null and old.status in ('reserved', 'payment_rejected'));
  end if;
  if new.assigned_to is distinct from old.assigned_to then
    perform public.note_order(new.id, 'assigned', jsonb_build_object('to', new.assigned_name, 'from', old.assigned_name));
  end if;
  if new.dispatched_at is not null and old.dispatched_at is null then
    perform public.note_order(new.id, 'dispatched', jsonb_build_object('packages', new.packages));
  end if;
  if new.source = 'store' and old.source = 'web' then
    perform public.note_order(new.id, 'taken');
  end if;
  if new.note is distinct from old.note then
    perform public.note_order(new.id, 'note', jsonb_build_object('text', coalesce(new.note, '')));
  end if;
  if new.shipping_override is distinct from old.shipping_override then
    perform public.note_order(new.id, 'shipping', jsonb_build_object('from', old.shipping_override, 'to', new.shipping_override));
  end if;
  if new.discount_override is distinct from old.discount_override then
    perform public.note_order(new.id, 'discount', jsonb_build_object('from', old.discount_override, 'to', new.discount_override));
  end if;
  if new.coupon_code is distinct from old.coupon_code then
    perform public.note_order(new.id, 'coupon', jsonb_build_object('from', old.coupon_code, 'to', new.coupon_code));
  end if;
  if new.use_points is distinct from old.use_points then
    perform public.note_order(new.id, 'points', jsonb_build_object('on', new.use_points));
  end if;
  if (new.delivery_province, new.delivery_municipality, new.delivery_sector, new.delivery_address)
    is distinct from (old.delivery_province, old.delivery_municipality, old.delivery_sector, old.delivery_address)
  then
    perform public.note_order(new.id, 'address', jsonb_build_object('text', nullif(concat_ws(', ', new.delivery_address, new.delivery_sector, new.delivery_municipality, new.delivery_province), '')));
  end if;
  if new.settlement_id is not null and old.settlement_id is null then
    perform public.note_order(new.id, 'settled', jsonb_build_object('number', (select number from public.delivery_settlements where id = new.settlement_id)));
  end if;
  return null;
end;
$$;
drop trigger if exists history_after_order on public.customer_orders;
create trigger history_after_order after insert or update on public.customer_orders
  for each row execute function public.history_of_order();

create or replace function public.history_of_item()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  line public.customer_order_items := case when tg_op = 'DELETE' then old else new end;
  was integer := case when tg_op = 'INSERT' then 0 else old.quantity end;
  now_is integer := case when tg_op = 'DELETE' then 0 else new.quantity end;
  item jsonb;
  latest public.order_history;
begin
  select jsonb_build_object('variant', variant.id, 'name', product.name, 'option', nullif(concat_ws(' · ', nullif(variant.color, ''), nullif(variant.design, ''), nullif(variant.size, '')), ''))
  into item
  from public.inventory_variants variant
  join public.inventory_products product on product.id = variant.product_id
  where variant.id = line.variant_id;
  item := coalesce(item, jsonb_build_object('variant', line.variant_id, 'name', line.product_name, 'option', line.option_name));
  if now_is <> was then
    perform public.note_order(line.order_id, 'item', item || jsonb_build_object('from', was, 'to', now_is));
  elsif tg_op = 'UPDATE' and new.scanned > old.scanned then
    -- Una línea por artículo y persona, no una por cada lectura.
    select * into latest from public.order_history
    where order_id = line.order_id and event = 'scanned' and actor_id is not distinct from (select auth.uid()) and detail ->> 'variant' = line.variant_id::text
      and id > coalesce((select max(id) from public.order_history where order_id = line.order_id and event = 'status'), 0)
    order by id desc limit 1;
    if latest.id is null then
      perform public.note_order(line.order_id, 'scanned', item || jsonb_build_object('units', new.scanned - old.scanned));
    else
      update public.order_history
      set detail = jsonb_set(detail, '{units}', to_jsonb((detail ->> 'units')::integer + new.scanned - old.scanned))
      where id = latest.id;
    end if;
  end if;
  return null;
exception when others then
  raise warning 'order_history: %', sqlerrm;
  return null;
end;
$$;
drop trigger if exists history_after_item on public.customer_order_items;
create trigger history_after_item after insert or delete or update of quantity, scanned on public.customer_order_items
  for each row execute function public.history_of_item();

-- Lo demás que le pasa a un pedido: pagos, abonos, paquetes, entregas fallidas, cambios, código máster y facturas revocadas.
create or replace function public.history_of_rest()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_table_name = 'order_changes' then
    -- El motivo de lo que se acaba de quitar.
    if new.reason is not null then
      update public.order_history set detail = detail || jsonb_build_object('reason', new.reason)
      where id = (select max(id) from public.order_history
        where order_id = new.order_id and event = 'item' and detail ->> 'variant' = new.variant_id::text and at = now());
    end if;
  elsif tg_table_name = 'customer_order_payments' then
    if tg_op = 'INSERT' then
      perform public.note_order(new.order_id, 'voucher', jsonb_build_object('amount', new.amount));
    elsif new.status <> old.status then
      perform public.note_order(new.order_id, 'payment', jsonb_build_object('amount', coalesce(new.credited, new.amount), 'status', new.status, 'reason', new.reason));
    end if;
  elsif tg_table_name = 'customer_order_deposits' then
    -- El que sale de un comprobante ya quedó anotado al aprobarlo.
    if tg_op = 'INSERT' and new.payment_id is null then
      perform public.note_order(new.order_id, 'deposit', jsonb_build_object('amount', new.amount, 'method', new.method));
    elsif tg_op = 'UPDATE' and new.removed_at is not null and old.removed_at is null then
      perform public.note_order(new.order_id, 'deposit_removed', jsonb_build_object('amount', new.amount));
    end if;
  elsif tg_table_name = 'order_packages' then
    if new.scanned_at is not null and old.scanned_at is null then
      perform public.note_order(new.order_id, 'package', jsonb_build_object('position', new.position));
    end if;
  elsif tg_table_name = 'delivery_attempts' then
    if tg_op = 'INSERT' and new.returned_at is null then
      perform public.note_order(new.order_id, 'undelivered', jsonb_build_object('reason', new.reason, 'text', new.detail));
    elsif tg_op = 'INSERT' or (new.returned_at is not null and old.returned_at is null) then
      perform public.note_order(new.order_id, 'came_back', jsonb_build_object('driver', new.driver_name));
    elsif new.reviewed_at is not null and old.reviewed_at is null then
      perform public.note_order(new.order_id, 'attempt_reviewed');
    end if;
  elsif tg_table_name = 'order_returns' then
    if tg_op = 'INSERT' or new.status <> old.status then
      perform public.note_order(new.order_id, 'return', jsonb_build_object('number', new.number, 'kind', new.kind, 'status', new.status, 'reason', new.reject_reason));
    elsif new.sent_at is not null and old.sent_at is null then
      perform public.note_order(new.order_id, 'return', jsonb_build_object('number', new.number, 'kind', new.kind, 'status', 'sent'));
    end if;
  elsif tg_table_name = 'master_code_uses' then
    if new.worked and new.order_id is not null then
      perform public.note_order(new.order_id, 'master', jsonb_build_object('text', new.detail));
    end if;
  elsif tg_table_name = 'invoice_revocations' then
    perform public.note_order(new.order_id, 'revoked', jsonb_build_object('invoice', new.invoice_number, 'reason', new.reason));
  end if;
  return null;
exception when others then
  raise warning 'order_history: %', sqlerrm;
  return null;
end;
$$;
revoke all on function public.history_of_order() from public, anon, authenticated;
revoke all on function public.history_of_item() from public, anon, authenticated;
revoke all on function public.history_of_rest() from public, anon, authenticated;
drop trigger if exists history_after_change on public.order_changes;
create trigger history_after_change after insert on public.order_changes for each row execute function public.history_of_rest();
drop trigger if exists history_after_payment on public.customer_order_payments;
create trigger history_after_payment after insert or update of status on public.customer_order_payments for each row execute function public.history_of_rest();
drop trigger if exists history_after_deposit on public.customer_order_deposits;
create trigger history_after_deposit after insert or update of removed_at on public.customer_order_deposits for each row execute function public.history_of_rest();
drop trigger if exists history_after_package on public.order_packages;
create trigger history_after_package after update of scanned_at on public.order_packages for each row execute function public.history_of_rest();
drop trigger if exists history_after_attempt on public.delivery_attempts;
create trigger history_after_attempt after insert or update on public.delivery_attempts for each row execute function public.history_of_rest();
drop trigger if exists history_after_return on public.order_returns;
create trigger history_after_return after insert or update on public.order_returns for each row execute function public.history_of_rest();
drop trigger if exists history_after_master_code on public.master_code_uses;
create trigger history_after_master_code after insert on public.master_code_uses for each row execute function public.history_of_rest();
drop trigger if exists history_after_revocation on public.invoice_revocations;
create trigger history_after_revocation after insert on public.invoice_revocations for each row execute function public.history_of_rest();

-- Imprimir no cambia el pedido: lo avisa la página.
create or replace function public.log_order_print(p_orders uuid[], p_kind text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  printed uuid;
begin
  perform public.require_order_staff(array['admin', 'seller', 'packer']);
  if p_kind is null or p_kind not in ('slip', 'invoice', 'package') or cardinality(p_orders) > 500 then
    raise exception 'INVALID_PRINT' using errcode = '22023';
  end if;
  foreach printed in array p_orders loop
    perform public.note_order(printed, 'printed', jsonb_build_object('what', p_kind));
  end loop;
end;
$$;
revoke all on function public.log_order_print(uuid[], text) from public, anon;
grant execute on function public.log_order_print(uuid[], text) to authenticated;

create or replace function public.order_history(p_order uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin', 'seller', 'packer', 'delivery']);
  return (
    select coalesce(jsonb_agg(jsonb_build_object('id', entry.id, 'at', entry.at, 'actor', entry.actor, 'kind', entry.actor_kind, 'event', entry.event, 'detail', entry.detail) order by entry.at, entry.id), '[]'::jsonb)
    from public.order_history entry where entry.order_id = p_order
  );
end;
$$;
revoke all on function public.order_history(uuid) from public, anon;
grant execute on function public.order_history(uuid) to authenticated;

-- De los pedidos de antes se anota lo que quedó guardado. Los que ya tienen historial no se tocan.
insert into public.order_history (order_id, at, actor, actor_kind, event, detail)
select past.order_id, past.at, past.actor, past.kind, past.event, jsonb_strip_nulls(past.detail)
from (
  select placed.id as order_id, placed.created_at as at, 1 as step,
    case when placed.source = 'store' and placed.seller_name <> 'Winky' then placed.seller_name end as actor,
    case when placed.source = 'web' then 'customer' when placed.seller_name = 'Winky' then 'winky' when placed.seller_name is null then 'system' else 'staff' end as kind,
    'created' as event, jsonb_build_object('source', placed.source, 'old', true) as detail
  from public.customer_orders placed
  union all
  select placed.id, placed.confirmed_at, 2, null, 'system', 'status', jsonb_build_object('to', 'confirmed', 'old', true)
  from public.customer_orders placed where placed.confirmed_at is not null
  union all
  select deposit.order_id, deposit.created_at, 3, deposit.created_by_name, case when deposit.created_by_name is null then 'system' else 'staff' end, 'deposit',
    jsonb_build_object('amount', deposit.amount, 'method', deposit.method)
  from public.customer_order_deposits deposit
  union all
  select change.order_id, change.created_at, 4, change.created_by_name, case when change.created_by_name is null then 'system' else 'staff' end, 'item',
    jsonb_build_object('variant', change.variant_id, 'name', change.product_name, 'option', nullif(change.option_name, ''), 'change', change.quantity, 'reason', change.reason)
  from public.order_changes change
  union all
  select placed.id, placed.dispatched_at, 5, placed.assigned_name, case when placed.assigned_name is null then 'system' else 'staff' end, 'dispatched', jsonb_build_object('packages', placed.packages)
  from public.customer_orders placed where placed.dispatched_at is not null
  union all
  select failed.order_id, failed.created_at, 6, failed.driver_name, case when failed.driver_name is null then 'system' else 'staff' end, 'undelivered', jsonb_build_object('reason', failed.reason, 'text', failed.detail)
  from public.delivery_attempts failed
  union all
  select placed.id, placed.collected_at, 7, placed.assigned_name, case when placed.assigned_name is null then 'system' else 'staff' end, 'status',
    jsonb_build_object('to', 'received', 'invoice', placed.invoice_number, 'cash', placed.cash_collected)
  from public.customer_orders placed where placed.collected_at is not null
) past
where not exists (select 1 from public.order_history known where known.order_id = past.order_id)
order by past.at, past.step;

-- WhaTicket reparte los clientes al azar: todas las vendedoras ven y atienden todos los apartados.
create or replace function public.due_orders()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
begin
  perform public.require_order_staff(array['admin', 'seller']);
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'order_id', placed.id, 'customer_id', customer.id, 'number', placed.number, 'units', placed.units, 'total', placed.total,
      'first_name', customer.first_name, 'name', concat_ws(' ', customer.first_name, customer.last_name), 'phone', customer.phone,
      'created_at', placed.created_at, 'contacted_at', placed.due_contacted_at, 'seller', case when placed.source = 'store' then placed.seller_name end
    ) order by placed.created_at), '[]'::jsonb)
    from public.customer_orders placed
    join public.customers customer on customer.id = placed.customer_id
    where placed.status = 'reserved' and placed.units is not null and placed.paid = 0
      and placed.created_at <= now() - interval '7 days'
  );
end;
$$;

create or replace function public.preparing_today()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
begin
  perform public.require_order_staff(array['admin', 'seller']);
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', route.id, 'name', route.name,
      'customers', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'order_id', placed.id, 'customer_id', customer.id, 'number', placed.number, 'units', placed.units, 'total', placed.total,
          'first_name', customer.first_name, 'name', concat_ws(' ', customer.first_name, customer.last_name), 'phone', customer.phone,
          'contacted', placed.route_contacted_on is not distinct from public.store_day(), 'public_token', placed.public_token,
          'reply', case when placed.route_reply_on = public.store_day() then placed.route_reply end,
          'reply_note', case when placed.route_reply_on = public.store_day() then placed.route_reply_note end,
          'delivery_days', public.delivery_days_of(
            case when placed.delivery_address is not null then placed.delivery_province else customer.province end,
            case when placed.delivery_address is not null then placed.delivery_municipality else customer.municipality end
          )
        ) order by customer.first_name, customer.last_name), '[]'::jsonb)
        from public.customer_orders placed
        join public.customers customer on customer.id = placed.customer_id
        where placed.status = 'reserved' and placed.units is not null
          and route.id = case when placed.delivery_address is not null then placed.delivery_route_id else customer.route_id end
      )
    ) order by route.name), '[]'::jsonb)
    from public.delivery_routes route
    where route.is_active and exists (
      select 1 from public.route_days planned
      where planned.route_id = route.id and planned.weekday = extract(dow from public.store_day())
    )
  );
end;
$$;

create or replace function public.mark_contacted(p_orders uuid[], p_kind text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
begin
  perform public.require_order_staff(array['admin', 'seller']);
  update public.customer_orders
  set due_contacted_at = case when p_kind = 'due' then now() else due_contacted_at end,
      route_contacted_on = case when p_kind = 'route' then public.store_day() else route_contacted_on end
  where id = any (p_orders) and status = 'reserved';
end;
$$;

create or replace function public.order_counts()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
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
    and (select public.has_staff_role(array['admin', 'seller']));
  -- Comprobantes que subieron los delivery al cobrar y faltan por confirmar.
  select count(*) into transfers from public.customer_order_payments payment
  join public.customer_orders placed on placed.id = payment.order_id
  where payment.status = 'submitted' and placed.status = 'packed';
  return counts || jsonb_build_object('due', due, 'transfers', transfers);
end;
$$;

notify pgrst, 'reload schema';
commit;

select 'LISTO: historial de cada pedido' as resultado;
