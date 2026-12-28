-- Winkel: el delivery sube la foto del depósito que hizo en el banco. Administración lo confirma en Pagos,
-- igual que los de los clientes, y lo confirmado se resta del efectivo que debe entregar en su cuadre.
-- Va después de 20261228220000_idle_watch.sql. Se puede repetir sin problema.
begin;

create table if not exists public.delivery_deposits (
  id uuid primary key default gen_random_uuid(),
  driver_id uuid not null references public.profiles(id) on delete cascade,
  driver_name text not null,
  amount numeric(12, 2) not null check (amount > 0 and amount <= 10000000),
  note text check (length(note) <= 200),
  photo_path text not null unique,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  reason text check (length(reason) <= 200),
  reviewed_at timestamptz,
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_by_name text,
  settlement_id uuid references public.delivery_settlements(id),
  created_at timestamptz not null default now()
);
create index if not exists delivery_deposits_status_idx on public.delivery_deposits (status, created_at desc);
create index if not exists delivery_deposits_open_idx on public.delivery_deposits (driver_id) where settlement_id is null;
alter table public.delivery_deposits enable row level security;
revoke all on public.delivery_deposits from public, anon, authenticated;
alter table public.delivery_settlements add column if not exists deposits numeric(12, 2) not null default 0;
drop trigger if exists note_staff_work on public.delivery_deposits;
create trigger note_staff_work after insert or update or delete on public.delivery_deposits for each row execute function public.note_staff_work();

create or replace function public.delivery_deposit_json(p_deposit public.delivery_deposits)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('id', p_deposit.id, 'driver', p_deposit.driver_name, 'note', p_deposit.note, 'amount', p_deposit.amount, 'photo_path', p_deposit.photo_path,
    'status', p_deposit.status, 'reason', p_deposit.reason, 'reviewed_by', p_deposit.reviewed_by_name, 'settled', p_deposit.settlement_id is not null, 'created_at', p_deposit.created_at);
$$;
revoke all on function public.delivery_deposit_json(public.delivery_deposits) from public, anon, authenticated;

create or replace function public.submit_delivery_deposit(p_amount numeric, p_note text, p_photo text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  driver text;
begin
  perform public.require_order_staff(array['delivery']);
  perform public.check_proof(p_photo);
  -- La foto de un recibo no sirve también como depósito.
  if exists (select 1 from public.delivery_expenses where photo_path = p_photo) then
    raise exception 'INVALID_DEPOSIT' using errcode = '22023';
  end if;
  select full_name into driver from public.profiles where id = (select auth.uid());
  insert into public.delivery_deposits (driver_id, driver_name, note, amount, photo_path)
  values ((select auth.uid()), driver, nullif(trim(p_note), ''), round(p_amount, 2), p_photo);
  insert into public.staff_messages (recipient_id, recipient_name, body, sender_id, sender_name)
  select boss.id, boss.full_name, format('Hice un depósito de RD$%s. Confírmalo en Pagos y depósitos.', to_char(round(p_amount, 2), 'FM999,999,990.00')), (select auth.uid()), driver
  from public.profiles boss where boss.role = 'admin';
exception when check_violation or not_null_violation or unique_violation then
  raise exception 'INVALID_DEPOSIT' using errcode = '22023';
end;
$$;
revoke all on function public.submit_delivery_deposit(numeric, text, text) from public, anon;
grant execute on function public.submit_delivery_deposit(numeric, text, text) to authenticated;

-- Puede quitar uno que puso mal, mientras nadie lo haya revisado.
create or replace function public.remove_delivery_deposit(p_deposit uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['delivery']);
  delete from public.delivery_deposits where id = p_deposit and driver_id = (select auth.uid()) and status = 'pending';
  if not found then
    raise exception 'WRONG_STATUS' using errcode = '22023';
  end if;
end;
$$;
revoke all on function public.remove_delivery_deposit(uuid) from public, anon;
grant execute on function public.remove_delivery_deposit(uuid) to authenticated;

-- Lo confirma administración, como los pagos de los clientes. Se puede corregir hasta que se cierre el cuadre.
create or replace function public.admin_review_delivery_deposit(p_deposit uuid, p_approve boolean, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  slip public.delivery_deposits;
begin
  perform public.require_order_staff(array['admin']);
  select * into slip from public.delivery_deposits where id = p_deposit for update;
  if slip.id is null or slip.settlement_id is not null or p_approve is null
    or slip.status = (case when p_approve then 'approved' else 'rejected' end) then
    raise exception 'WRONG_STATUS' using errcode = '22023';
  end if;
  update public.delivery_deposits set status = case when p_approve then 'approved' else 'rejected' end,
    reason = case when p_approve then null else nullif(left(trim(p_reason), 200), '') end,
    reviewed_at = now(), reviewed_by = (select auth.uid()), reviewed_by_name = (select full_name from public.profiles where id = (select auth.uid()))
  where id = p_deposit;
  insert into public.staff_messages (recipient_id, recipient_name, body, sender_name)
  select driver.id, driver.full_name, format('Tu depósito de RD$%s fue %s', to_char(slip.amount, 'FM999,999,990.00'),
    case when p_approve then 'confirmado: ya se restó de lo que debes entregar.' else 'rechazado' || coalesce(': ' || nullif(left(trim(p_reason), 200), ''), '') || '. No se resta de tu cuadre.' end), 'Winkel'
  from public.profiles driver where driver.id = slip.driver_id;
end;
$$;
revoke all on function public.admin_review_delivery_deposit(uuid, boolean, text) from public, anon;
grant execute on function public.admin_review_delivery_deposit(uuid, boolean, text) to authenticated;

create or replace function public.admin_delivery_deposits(p_state text, p_search text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin']);
  return (
    select coalesce(jsonb_agg(public.delivery_deposit_json(found.slip) order by found.created_at desc), '[]'::jsonb)
    from (
      select kept as slip, kept.created_at from public.delivery_deposits kept
      where status = p_state and (coalesce(trim(p_search), '') = '' or position(lower(trim(p_search)) in lower(driver_name || ' ' || coalesce(note, ''))) > 0)
      order by created_at desc limit 100
    ) found
  );
end;
$$;
revoke all on function public.admin_delivery_deposits(text, text) from public, anon;
grant execute on function public.admin_delivery_deposits(text, text) to authenticated;

-- Al cerrar se restan los recibos aprobados y los depósitos confirmados que se vieron en pantalla.
drop function if exists public.admin_close_settlement(uuid, uuid[], numeric, text, uuid[]);
create or replace function public.admin_close_settlement(p_driver uuid, p_orders uuid[], p_received numeric, p_note text, p_expenses uuid[] default '{}', p_deposits uuid[] default '{}')
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  settled public.delivery_settlements;
  expected numeric;
  spent numeric;
  found_orders integer;
  found_expenses integer;
  deposited numeric;
  found_deposits integer;
begin
  perform public.require_order_staff(array['admin']);
  perform 1 from public.customer_orders where id = any (p_orders) order by id for update;
  select count(*), sum(cash_collected) into found_orders, expected from public.customer_orders
  where id = any (p_orders) and assigned_to = p_driver and settlement_id is null
    and collected_at is not null and status in ('received', 'delivered');
  if found_orders = 0 or found_orders is distinct from cardinality(p_orders) then
    raise exception 'WRONG_STATUS' using errcode = '22023';
  end if;
  perform 1 from public.delivery_expenses where id = any (p_expenses) order by id for update;
  select count(*), coalesce(sum(amount), 0) into found_expenses, spent from public.delivery_expenses
  where id = any (p_expenses) and driver_id = p_driver and status = 'approved' and settlement_id is null;
  if found_expenses <> coalesce(cardinality(p_expenses), 0) then
    raise exception 'WRONG_STATUS' using errcode = '22023';
  end if;
  perform 1 from public.delivery_deposits where id = any (p_deposits) order by id for update;
  select count(*), coalesce(sum(amount), 0) into found_deposits, deposited from public.delivery_deposits
  where id = any (p_deposits) and driver_id = p_driver and status = 'approved' and settlement_id is null;
  if found_deposits <> coalesce(cardinality(p_deposits), 0) then
    raise exception 'WRONG_STATUS' using errcode = '22023';
  end if;
  insert into public.delivery_settlements (driver_id, driver_name, cash, deposits, expenses, received, note, created_by, created_by_name)
  values (
    p_driver, (select full_name from public.profiles where id = p_driver), expected, deposited, spent, round(p_received, 2), nullif(trim(p_note), ''),
    (select auth.uid()), (select full_name from public.profiles where id = (select auth.uid()))
  ) returning * into settled;
  update public.customer_orders set settlement_id = settled.id, status = 'delivered' where id = any (p_orders);
  update public.delivery_expenses set settlement_id = settled.id where id = any (p_expenses);
  update public.delivery_deposits set settlement_id = settled.id where id = any (p_deposits);
  return settled.number;
end;
$$;
revoke all on function public.admin_close_settlement(uuid, uuid[], numeric, text, uuid[], uuid[]) from public, anon;
grant execute on function public.admin_close_settlement(uuid, uuid[], numeric, text, uuid[], uuid[]) to authenticated;

create or replace function public.delivery_report(p_driver uuid default null)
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
    -- Los que faltan por descontar; los rechazados se ven una semana.
    'expenses', (
      select coalesce(jsonb_agg(public.delivery_expense_json(receipt) order by receipt.created_at desc), '[]'::jsonb) from public.delivery_expenses receipt
      where receipt.driver_id = driver and receipt.settlement_id is null and (receipt.status <> 'rejected' or receipt.reviewed_at > now() - interval '7 days')
    ),
    -- Los depósitos que faltan por descontar; los rechazados se ven una semana.
    'deposits', (
      select coalesce(jsonb_agg(public.delivery_deposit_json(slip) order by slip.created_at desc), '[]'::jsonb) from public.delivery_deposits slip
      where slip.driver_id = driver and slip.settlement_id is null and (slip.status <> 'rejected' or slip.reviewed_at > now() - interval '7 days')
    ),
    -- Artículos de clientes que recogió y todavía tiene.
    'returns', (
      select coalesce(jsonb_agg(public.return_json(asked.id) order by asked.number), '[]'::jsonb)
      from public.order_returns asked where asked.collected_by = driver and asked.status = 'collected'
    ),
    'undelivered', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', placed.id, 'number', placed.number, 'customer', concat_ws(' ', customer.first_name, customer.last_name),
        'total', placed.total, 'packages', placed.packages, 'dispatched', placed.dispatched_at is not null, 'attempt', (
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
        'id', recent.id, 'number', recent.number, 'created_at', recent.created_at, 'cash', recent.cash, 'expenses', recent.expenses, 'deposits', recent.deposits,
        'slips', (select coalesce(jsonb_agg(public.delivery_deposit_json(slip) order by slip.created_at), '[]'::jsonb) from public.delivery_deposits slip where slip.settlement_id = recent.id),
        'receipts', (select coalesce(jsonb_agg(public.delivery_expense_json(receipt) order by receipt.created_at), '[]'::jsonb) from public.delivery_expenses receipt where receipt.settlement_id = recent.id),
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
  return counts || jsonb_build_object('due', due, 'transfers', transfers, 'deposits', (
    select count(*) from public.delivery_deposits where status = 'pending' and (select public.has_admin_role())
  ));
end;
$$;

commit;
notify pgrst, 'reload schema';
select 'LISTO: depósitos del delivery' as resultado;
