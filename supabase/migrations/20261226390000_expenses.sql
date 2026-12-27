-- Gastos de la tienda, gastos fijos de cada mes y la ganancia bruta y neta.
-- Va después de 20261226350000_points_and_coupons.sql. Se puede ejecutar más de una vez.
begin;

create table if not exists public.recurring_expenses (
  id uuid primary key default gen_random_uuid(),
  category text not null check (length(trim(category)) between 2 and 40),
  note text check (length(note) <= 200),
  amount numeric(12, 2) not null check (amount > 0 and amount <= 10000000),
  method text not null check (method in ('cash', 'transfer', 'card')),
  -- 31 es siempre el último día del mes.
  month_day integer not null check (month_day between 1 and 31),
  starts_on date not null,
  is_active boolean not null default true,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.expenses (
  id uuid primary key default gen_random_uuid(),
  day date not null,
  category text not null check (length(trim(category)) between 2 and 40),
  note text check (length(note) <= 200),
  amount numeric(12, 2) not null check (amount > 0 and amount <= 10000000),
  method text not null check (method in ('cash', 'transfer', 'card')),
  recurring_id uuid references public.recurring_expenses(id) on delete set null,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz,
  updated_by uuid references public.profiles(id) on delete set null,
  -- No se borran: queda quién lo quitó, y un gasto fijo quitado no vuelve a aparecer ese mes.
  removed_at timestamptz,
  removed_by uuid references public.profiles(id) on delete set null
);
create index if not exists expenses_day_idx on public.expenses (day) where removed_at is null;
-- Una sola vez al mes, aunque se le cambie la fecha.
alter table public.expenses add column if not exists recurring_month date;
create unique index if not exists expenses_recurring_idx on public.expenses (recurring_id, recurring_month);

alter table public.recurring_expenses enable row level security;
alter table public.expenses enable row level security;
revoke all on public.recurring_expenses, public.expenses from anon, authenticated;

-- Anota los gastos fijos que ya tocaban.
create or replace function public.add_due_expenses()
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.expenses (day, category, note, amount, method, recurring_id, recurring_month, created_by)
  select due.day, fixed.category, fixed.note, fixed.amount, fixed.method, fixed.id, due.month, fixed.created_by
  from public.recurring_expenses fixed
  cross join lateral generate_series(date_trunc('month', fixed.starts_on::timestamp), date_trunc('month', public.store_day()::timestamp), interval '1 month') months(first)
  cross join lateral (
    select months.first::date as month, least(months.first::date + fixed.month_day - 1, (months.first + interval '1 month - 1 day')::date) as day
  ) due
  where fixed.is_active and due.day between fixed.starts_on and public.store_day()
  on conflict (recurring_id, recurring_month) do nothing;
$$;
revoke all on function public.add_due_expenses() from public, anon, authenticated;

create or replace function public.admin_save_expense(p_expense uuid, p_day date, p_category text, p_note text, p_amount numeric, p_method text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  saved uuid;
begin
  perform public.require_order_staff(array['admin']);
  if p_day > public.store_day() or p_day < date '2020-01-01' then
    raise exception 'INVALID_DAY' using errcode = '22023';
  end if;
  if p_expense is null then
    insert into public.expenses (day, category, note, amount, method, created_by)
    values (p_day, trim(p_category), nullif(trim(p_note), ''), round(p_amount, 2), p_method, (select auth.uid()))
    returning id into saved;
  else
    update public.expenses set day = p_day, category = trim(p_category), note = nullif(trim(p_note), ''), amount = round(p_amount, 2), method = p_method,
      updated_at = now(), updated_by = (select auth.uid())
    where id = p_expense and removed_at is null
    returning id into saved;
    if saved is null then
      raise exception 'EXPENSE_NOT_FOUND' using errcode = '22023';
    end if;
  end if;
  return saved;
exception when check_violation or not_null_violation then
  raise exception 'INVALID_EXPENSE' using errcode = '22023';
end;
$$;
revoke all on function public.admin_save_expense(uuid, date, text, text, numeric, text) from public, anon;
grant execute on function public.admin_save_expense(uuid, date, text, text, numeric, text) to authenticated;

create or replace function public.admin_remove_expense(p_expense uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin']);
  update public.expenses set removed_at = now(), removed_by = (select auth.uid()) where id = p_expense and removed_at is null;
end;
$$;
revoke all on function public.admin_remove_expense(uuid) from public, anon;
grant execute on function public.admin_remove_expense(uuid) to authenticated;

create or replace function public.admin_add_recurring_expense(p_category text, p_note text, p_amount numeric, p_method text, p_month_day integer, p_this_month boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin']);
  insert into public.recurring_expenses (category, note, amount, method, month_day, starts_on, created_by)
  values (trim(p_category), nullif(trim(p_note), ''), round(p_amount, 2), p_method, p_month_day,
    case when p_this_month then date_trunc('month', public.store_day()::timestamp)::date else public.store_day() + 1 end, (select auth.uid()));
  perform public.add_due_expenses();
exception when check_violation or not_null_violation then
  raise exception 'INVALID_EXPENSE' using errcode = '22023';
end;
$$;
revoke all on function public.admin_add_recurring_expense(text, text, numeric, text, integer, boolean) from public, anon;
grant execute on function public.admin_add_recurring_expense(text, text, numeric, text, integer, boolean) to authenticated;

-- Deja de repetirse; lo ya anotado se queda.
create or replace function public.admin_end_recurring_expense(p_recurring uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin']);
  update public.recurring_expenses set is_active = false where id = p_recurring;
end;
$$;
revoke all on function public.admin_end_recurring_expense(uuid) from public, anon;
grant execute on function public.admin_end_recurring_expense(uuid) to authenticated;

-- La nómina que corresponde a unas fechas: cada quincena, repartida entre sus días.
-- La pagada cuenta por lo que se pagó; la que falta, por lo que va hoy en Pagos de nómina.
create or replace function public.payroll_cost(p_from date, p_to date)
returns table (paid numeric, unpaid numeric)
language sql
stable
security definer
set search_path = ''
as $$
  with halves as (
    select first::date as starts from generate_series(date_trunc('month', p_from::timestamp), date_trunc('month', p_to::timestamp), interval '1 month') first
    union all
    select first::date + 15 from generate_series(date_trunc('month', p_from::timestamp), date_trunc('month', p_to::timestamp), interval '1 month') first
  ),
  shares as (
    select starts, (least(public.period_end(starts), p_to, public.store_day()) - greatest(starts, p_from) + 1)::numeric / (public.period_end(starts) - starts + 1) as share
    from halves
  ),
  owed as (
    select shares.share, payroll.paid_at is not null as is_paid,
      (coalesce(payroll.summary, public.payroll_summary(person.id, shares.starts)) ->> 'pay')::numeric as pay
    from shares
    cross join public.profiles person
    left join public.staff_payroll payroll on payroll.profile_id = person.id and payroll.starts = shares.starts
    where shares.share > 0 and (payroll.profile_id is not null or public.works_in_store(person.id))
  )
  select coalesce(round(sum(pay * share) filter (where is_paid), 2), 0), coalesce(round(sum(pay * share) filter (where not is_paid), 2), 0) from owed;
$$;
revoke all on function public.payroll_cost(date, date) from public, anon, authenticated;

create or replace function public.finance_report(p_from date, p_to date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  sales jsonb;
  payroll record;
  spent numeric;
begin
  -- "sales_report" comprueba el permiso y las fechas.
  sales := public.sales_report(p_from, p_to);
  perform public.add_due_expenses();
  select * into payroll from public.payroll_cost(p_from, p_to);
  select coalesce(sum(amount), 0) into spent from public.expenses where day between p_from and p_to and removed_at is null;
  return jsonb_build_object(
    'products', (sales ->> 'amount')::numeric,
    'cost', (sales ->> 'cost')::numeric,
    -- Lo vendido sin costo registrado no se sabe cuánto dejó: no suma como ganancia.
    'unknown', (sales ->> 'amount')::numeric - (sales ->> 'cost')::numeric - (sales ->> 'profit')::numeric,
    'without_cost', (sales ->> 'without_cost')::numeric,
    'shipping', (sales ->> 'shipping')::numeric,
    'gross', (sales ->> 'profit')::numeric + (sales ->> 'shipping')::numeric,
    'expenses', spent,
    'payroll_paid', payroll.paid, 'payroll_unpaid', payroll.unpaid,
    'net', (sales ->> 'profit')::numeric + (sales ->> 'shipping')::numeric - spent - payroll.paid - payroll.unpaid,
    'categories', (
      select coalesce(jsonb_agg(jsonb_build_object('category', category, 'amount', amount, 'count', entries) order by amount desc, category), '[]'::jsonb)
      from (select category, sum(amount) as amount, count(*) as entries from public.expenses where day between p_from and p_to and removed_at is null group by category) totals
    ),
    'entries', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', entry.id, 'day', entry.day, 'category', entry.category, 'note', entry.note, 'amount', entry.amount, 'method', entry.method,
        'recurring', entry.recurring_id is not null, 'by', person.full_name
      ) order by entry.day desc, entry.created_at desc), '[]'::jsonb)
      from public.expenses entry left join public.profiles person on person.id = entry.created_by
      where entry.day between p_from and p_to and entry.removed_at is null
    ),
    'recurring', (
      select coalesce(jsonb_agg(jsonb_build_object('id', id, 'category', category, 'note', note, 'amount', amount, 'method', method, 'month_day', month_day) order by month_day, category), '[]'::jsonb)
      from public.recurring_expenses where is_active
    ),
    -- Las categorías propias, para no escribirlas otra vez.
    'used', (select coalesce(jsonb_agg(distinct category), '[]'::jsonb) from public.expenses where removed_at is null)
  );
end;
$$;
revoke all on function public.finance_report(date, date) from public, anon;
grant execute on function public.finance_report(date, date) to authenticated;

commit;
notify pgrst, 'reload schema';
select 'LISTO: gastos y ganancias' as resultado;
