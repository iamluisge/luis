-- Al cancelar un pedido se le avisa al cliente: por WhatsApp a todos, y también en la web y por correo a quien tiene cuenta.
-- Al acumular 3 pedidos cancelados, el código se cancela solo. Reactivarlo cuesta RD$390, y después un cancelado más es para siempre.
-- «Anulado» no cuenta y no manda este aviso.
-- Va después de 20270101060000_live_panel.sql. Se puede repetir sin problema.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

-- Lo que el cliente todavía no ha visto en la web.
create table if not exists public.order_cancel_notices (
  order_id uuid primary key references public.customer_orders(id) on delete cascade,
  customer_id uuid not null references public.customers(id) on delete cascade,
  created_at timestamptz not null default now(),
  seen_at timestamptz
);
create index if not exists order_cancel_notices_unseen on public.order_cancel_notices (customer_id) where seen_at is null;
alter table public.order_cancel_notices enable row level security;
revoke all on public.order_cancel_notices from public, anon, authenticated, service_role;

alter table public.whatsapp_queue drop constraint if exists whatsapp_queue_kind_check;
alter table public.whatsapp_queue add constraint whatsapp_queue_kind_check check (kind in ('due', 'route', 'inactive', 'price', 'location', 'cancelled', 'reactivated', 'stock', 'strike'));

create or replace function public.cancel_code_after_cancelled_orders()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  buyer public.customers;
  total integer;
  numbers text;
  several boolean;
begin
  if new.status <> 'cancelled' then return null; end if;
  select * into buyer from public.customers where id = new.customer_id for update;
  -- Con el código ya cancelado, el cliente ya recibió esa alerta.
  if not buyer.is_active then return null; end if;
  select count(*) into total from public.customer_orders where customer_id = buyer.id and status = 'cancelled';

  -- El que estaba por salir se cambia por uno con todos los pedidos.
  update public.whatsapp_queue set status = 'cancelled', done_at = now()
  where customer_id = buyer.id and kind = 'strike' and status = 'waiting'
  returning variables ->> 1 into numbers;

  if buyer.reactivated_at is not null or total >= 3 then
    -- El aviso del código cancelado sale solo: tell_customer_about_code.
    update public.customers
    set is_active = false,
        permanently_cancelled = buyer.reactivated_at is not null,
        cancel_reason = case
          when buyer.reactivated_at is not null then 'Pedido cancelado después de la reactivación. Depósito perdido.'
          else 'Tres pedidos cancelados'
        end,
        status_changed_at = clock_timestamp(),
        status_changed_by = null
    where id = buyer.id;
    return null;
  end if;

  if buyer.profile_id is not null then
    insert into public.order_cancel_notices (order_id, customer_id) values (new.id, buyer.id) on conflict do nothing;
  end if;
  if buyer.phone is null then return null; end if;
  several := numbers is not null;
  numbers := concat_ws(' y ', numbers, new.number::text);
  insert into public.whatsapp_queue (kind, customer_id, phone, name, body, variables)
  values ('strike', buyer.id, buyer.phone, buyer.first_name,
    format(E'🚨 *%s*\n\nHola, %s. Cancelamos %s *N.º %s* por irresponsabilidad: no se cumplió con lo acordado.\n\n⚠️ Llevas *%s de 3* pedidos cancelados. Al tercero se cancela tu código, y reactivarlo cuesta *RD$390*.\n\n*Winkel*',
      case when several then 'Pedidos cancelados' else 'Pedido cancelado' end, buyer.first_name,
      case when several then 'tus pedidos' else 'tu pedido' end, numbers, total),
    jsonb_build_array(buyer.first_name, numbers))
  on conflict do nothing;
  return null;
end;
$$;
revoke all on function public.cancel_code_after_cancelled_orders() from public, anon, authenticated;

-- Va delante de los recordatorios, como los demás avisos del código.
do $$
declare
  definition text := pg_get_functiondef('public.claim_whatsapp_queue()'::regprocedure);
begin
  if position('''stock'', ''strike'')' in definition) = 0 then
    if position('(kind in (''cancelled'', ''reactivated'', ''stock'')) desc' in definition) = 0 then raise exception 'claim_whatsapp_queue cambió: hay que revisarla'; end if;
    execute replace(definition, '(kind in (''cancelled'', ''reactivated'', ''stock'')) desc', '(kind in (''cancelled'', ''reactivated'', ''stock'', ''strike'')) desc');
  end if;
end;
$$;

-- La alerta de la web: los pedidos cancelados que no ha visto, y cuántos lleva.
create or replace function public.my_cancelled_orders()
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select case when count(*) = 0 then null else jsonb_build_object(
    'numbers', jsonb_agg(placed.number order by placed.number),
    'total', (select count(*) from public.customer_orders every_one where every_one.customer_id = buyer.id and every_one.status = 'cancelled')
  ) end
  from public.customers buyer
  join public.order_cancel_notices notice on notice.customer_id = buyer.id and notice.seen_at is null
  join public.customer_orders placed on placed.id = notice.order_id and placed.status = 'cancelled'
  where buyer.profile_id = (select auth.uid())
  group by buyer.id;
$$;
create or replace function public.seen_cancelled_orders(p_numbers bigint[])
returns void
language sql security definer set search_path = ''
as $$
  update public.order_cancel_notices notice set seen_at = now()
  from public.customers buyer, public.customer_orders placed
  where buyer.profile_id = (select auth.uid()) and notice.customer_id = buyer.id and notice.seen_at is null
    and placed.id = notice.order_id and placed.number = any (p_numbers);
$$;
revoke all on function public.my_cancelled_orders(), public.seen_cancelled_orders(bigint[]) from public, anon;
grant execute on function public.my_cancelled_orders(), public.seen_cancelled_orders(bigint[]) to authenticated;

-- El cliente también ve los apartados que se eliminaron, y puede abrir cualquier pedido aunque ya esté cerrado.
create or replace function public.my_removed_orders()
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(to_jsonb(recent) order by recent.number desc), '[]'::jsonb)
  from (
    select placed.id, placed.number, placed.status, placed.units, placed.total, placed.paid, placed.credit_applied, placed.invoice_number, placed.created_at,
      placed.delivery_method, placed.transfer_amount, placed.payment_reason, placed.payment_due_at, placed.shipping_info,
      placed.public_token, placed.delivery_date
    from public.customer_orders placed
    join public.customers customer on customer.id = placed.customer_id
    where customer.profile_id = (select auth.uid()) and placed.status = 'expired' and placed.units > 0
      and exists (select 1 from public.customer_order_items item where item.order_id = placed.id)
    order by placed.number desc
    limit 200
  ) recent;
$$;
revoke all on function public.my_removed_orders() from public, anon;
grant execute on function public.my_removed_orders() to authenticated;

-- Igual que order_receipt, pero de lo que ya se cerró. Va aparte para que los avisos nunca manden la cuenta de un pedido anulado.
do $$
declare
  definition text := replace(pg_get_functiondef('public.order_receipt(uuid)'::regprocedure), E'\r\n', E'\n');
  was constant text := 'placed.status in (''reserved'', ''confirmed'', ''collecting'', ''preparing'', ''packed'', ''shipped'', ''received'', ''delivered'')';
begin
  if position(was in definition) = 0 or position('public.order_receipt(' in definition) = 0 then raise exception 'order_receipt cambió: hay que revisarla'; end if;
  execute replace(replace(definition, was, 'placed.status in (''voided'', ''cancelled'', ''expired'', ''payment_review'', ''payment_rejected'')'), 'public.order_receipt(', 'public.closed_order_receipt(');
end;
$$;
revoke all on function public.closed_order_receipt(uuid) from public;
grant execute on function public.closed_order_receipt(uuid) to anon, authenticated;

commit;
notify pgrst, 'reload schema';
select 'LISTO: aviso de pedido cancelado y código cancelado al tercero' as resultado;
