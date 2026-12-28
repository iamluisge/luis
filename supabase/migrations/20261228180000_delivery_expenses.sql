-- Recibos del delivery: sube la foto de lo que gastó (combustible, peajes…), el dueño lo aprueba o lo rechaza,
-- y lo aprobado se resta del efectivo que debe entregar en su cuadre. Se puede ejecutar más de una vez.
begin;

create table if not exists public.delivery_expenses (
  id uuid primary key default gen_random_uuid(),
  driver_id uuid not null references public.profiles(id) on delete cascade,
  driver_name text not null,
  category text not null check (length(trim(category)) between 2 and 40),
  note text check (length(note) <= 200),
  amount numeric(12, 2) not null check (amount > 0 and amount <= 1000000),
  photo_path text not null unique,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  reason text check (length(reason) <= 200),
  reviewed_at timestamptz,
  reviewed_by uuid references public.profiles(id) on delete set null,
  -- El cuadre donde se descontó, y el gasto de la tienda que se anotó al aprobarlo.
  settlement_id uuid references public.delivery_settlements(id),
  expense_id uuid references public.expenses(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists delivery_expenses_open_idx on public.delivery_expenses (driver_id) where settlement_id is null;
alter table public.delivery_expenses enable row level security;
revoke all on public.delivery_expenses from public, anon, authenticated;
alter table public.delivery_settlements add column if not exists expenses numeric(12, 2) not null default 0;

create or replace function public.delivery_expense_json(p_expense public.delivery_expenses)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('id', p_expense.id, 'driver', p_expense.driver_name, 'category', p_expense.category, 'note', p_expense.note, 'amount', p_expense.amount,
    'photo_path', p_expense.photo_path, 'status', p_expense.status, 'reason', p_expense.reason, 'created_at', p_expense.created_at);
$$;
revoke all on function public.delivery_expense_json(public.delivery_expenses) from public, anon, authenticated;

create or replace function public.submit_delivery_expense(p_category text, p_amount numeric, p_note text, p_photo text)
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
  select full_name into driver from public.profiles where id = (select auth.uid());
  insert into public.delivery_expenses (driver_id, driver_name, category, note, amount, photo_path)
  values ((select auth.uid()), driver, trim(p_category), nullif(trim(p_note), ''), round(p_amount, 2), p_photo);
  insert into public.staff_messages (recipient_id, recipient_name, body, sender_id, sender_name)
  select owner.id, owner.full_name, format('Subí un recibo de %s por RD$%s. Revísalo en Cuadres de delivery para aprobarlo o rechazarlo.', trim(p_category), to_char(round(p_amount, 2), 'FM999,999,990.00')), (select auth.uid()), driver
  from public.profiles owner where owner.is_owner;
exception when check_violation or not_null_violation or unique_violation then
  raise exception 'INVALID_EXPENSE' using errcode = '22023';
end;
$$;
revoke all on function public.submit_delivery_expense(text, numeric, text, text) from public, anon;
grant execute on function public.submit_delivery_expense(text, numeric, text, text) to authenticated;

-- El delivery puede quitar uno que puso mal, mientras nadie lo haya revisado.
create or replace function public.remove_delivery_expense(p_expense uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['delivery']);
  delete from public.delivery_expenses where id = p_expense and driver_id = (select auth.uid()) and status = 'pending';
  if not found then
    raise exception 'WRONG_STATUS' using errcode = '22023';
  end if;
end;
$$;
revoke all on function public.remove_delivery_expense(uuid) from public, anon;
grant execute on function public.remove_delivery_expense(uuid) to authenticated;

-- Solo el administrador principal decide. Puede cambiar de opinión hasta que se cierre el cuadre.
create or replace function public.owner_review_delivery_expense(p_expense uuid, p_approve boolean, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  receipt public.delivery_expenses;
  saved uuid;
begin
  if not exists (select 1 from public.profiles where id = (select auth.uid()) and is_owner and role = 'admin') then
    raise exception 'OWNER_REQUIRED' using errcode = '42501';
  end if;
  select * into receipt from public.delivery_expenses where id = p_expense for update;
  if receipt.id is null or receipt.settlement_id is not null or p_approve is null
    or receipt.status = (case when p_approve then 'approved' else 'rejected' end) then
    raise exception 'WRONG_STATUS' using errcode = '22023';
  end if;
  if p_approve then
    -- También cuenta en Gastos y ganancias, sin tener que anotarlo otra vez.
    insert into public.expenses (day, category, note, amount, method, created_by)
    values ((receipt.created_at at time zone 'America/Santo_Domingo')::date, receipt.category, left(concat_ws(' · ', 'Delivery ' || receipt.driver_name, receipt.note), 200), receipt.amount, 'cash', (select auth.uid()))
    returning id into saved;
  elsif receipt.expense_id is not null then
    update public.expenses set removed_at = now(), removed_by = (select auth.uid()) where id = receipt.expense_id and removed_at is null;
  end if;
  update public.delivery_expenses set status = case when p_approve then 'approved' else 'rejected' end,
    reason = case when p_approve then null else nullif(left(trim(p_reason), 200), '') end,
    reviewed_at = now(), reviewed_by = (select auth.uid()), expense_id = saved
  where id = p_expense;
  insert into public.staff_messages (recipient_id, recipient_name, body, sender_name)
  select driver.id, driver.full_name, format('Tu recibo de %s por RD$%s fue %s', receipt.category, to_char(receipt.amount, 'FM999,999,990.00'),
    case when p_approve then 'aprobado: ya se restó de lo que debes entregar.' else 'rechazado' || coalesce(': ' || nullif(left(trim(p_reason), 200), ''), '') || '. No se resta de tu cuadre.' end), 'Winkel'
  from public.profiles driver where driver.id = receipt.driver_id;
end;
$$;
revoke all on function public.owner_review_delivery_expense(uuid, boolean, text) from public, anon;
grant execute on function public.owner_review_delivery_expense(uuid, boolean, text) to authenticated;

-- Los recibos por revisar, de todos los delivery.
create or replace function public.delivery_expenses_to_review()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin']);
  return (select coalesce(jsonb_agg(public.delivery_expense_json(receipt) order by receipt.created_at), '[]'::jsonb) from public.delivery_expenses receipt where receipt.status = 'pending');
end;
$$;
revoke all on function public.delivery_expenses_to_review() from public, anon;
grant execute on function public.delivery_expenses_to_review() to authenticated;

-- Al cerrar se restan los recibos aprobados que se vieron en pantalla.
drop function if exists public.admin_close_settlement(uuid, uuid[], numeric, text);
create or replace function public.admin_close_settlement(p_driver uuid, p_orders uuid[], p_received numeric, p_note text, p_expenses uuid[] default '{}')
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
  insert into public.delivery_settlements (driver_id, driver_name, cash, expenses, received, note, created_by, created_by_name)
  values (
    p_driver, (select full_name from public.profiles where id = p_driver), expected, spent, round(p_received, 2), nullif(trim(p_note), ''),
    (select auth.uid()), (select full_name from public.profiles where id = (select auth.uid()))
  ) returning * into settled;
  update public.customer_orders set settlement_id = settled.id, status = 'delivered' where id = any (p_orders);
  update public.delivery_expenses set settlement_id = settled.id where id = any (p_expenses);
  return settled.number;
end;
$$;
revoke all on function public.admin_close_settlement(uuid, uuid[], numeric, text, uuid[]) from public, anon;
grant execute on function public.admin_close_settlement(uuid, uuid[], numeric, text, uuid[]) to authenticated;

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
        'id', recent.id, 'number', recent.number, 'created_at', recent.created_at, 'cash', recent.cash, 'expenses', recent.expenses,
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
revoke all on function public.delivery_report(uuid) from public, anon;
grant execute on function public.delivery_report(uuid) to authenticated;

commit;
notify pgrst, 'reload schema';
select 'LISTO: recibos del delivery' as resultado;
