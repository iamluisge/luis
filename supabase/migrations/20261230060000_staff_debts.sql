-- Lo que un empleado debe a la tienda: mercancía a crédito y préstamos, con sus abonos. El abono puede ser en efectivo,
-- por transferencia o descontado de una quincena. No cambia el sueldo ni los gastos: es dinero que vuelve a la tienda.
-- Va después de 20261230050000_sales_commission.sql. Se puede repetir sin problema.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

create table if not exists public.staff_debts (
  -- Lo pone la página: si el mismo envío llega dos veces, se anota una sola.
  id uuid primary key,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('goods', 'loan', 'payment')),
  amount numeric(12, 2) not null check (amount > 0),
  method text check (method in ('cash', 'transfer', 'payroll')),
  -- La quincena de la que se descuenta.
  starts date,
  note text check (length(note) <= 200),
  day date not null default public.store_day(),
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null,
  created_by_name text,
  removed_at timestamptz,
  removed_by uuid references public.profiles(id) on delete set null,
  check ((kind = 'payment') = (method is not null)),
  check (coalesce(method = 'payroll', false) = (starts is not null))
);
create index if not exists staff_debts_profile_idx on public.staff_debts (profile_id, created_at);
alter table public.staff_debts enable row level security;
revoke all on public.staff_debts from anon, authenticated;

create or replace function public.staff_debt_balance(p_account uuid)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(case when kind = 'payment' then -amount else amount end), 0) from public.staff_debts where profile_id = p_account and removed_at is null;
$$;

create or replace function public.admin_add_staff_debt(p_id uuid, p_account uuid, p_kind text, p_amount numeric, p_method text, p_starts date, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  net numeric;
begin
  perform public.require_payroll_admin(p_account);
  -- De uno en uno por empleado: dos abonos a la vez no pueden pasar de lo que debe.
  perform 1 from public.profiles where id = p_account for no key update;
  if exists (select 1 from public.staff_debts where id = p_id) then
    return;
  end if;
  if p_id is null or p_kind is null or p_amount is null or round(p_amount, 2) <= 0 or p_amount > 10000000
    or p_kind not in ('goods', 'loan', 'payment') or p_kind = 'payment' and coalesce(p_method, '') not in ('cash', 'transfer', 'payroll') then
    raise exception 'INVALID_DEBT' using errcode = '22023';
  end if;
  if p_kind <> 'payment' and not public.is_on_payroll(p_account) then
    raise exception 'ACCOUNT_NOT_ELIGIBLE' using errcode = '22023';
  end if;
  if p_kind = 'payment' then
    if round(p_amount, 2) > public.staff_debt_balance(p_account) then
      raise exception 'MORE_THAN_OWED' using errcode = '22023';
    end if;
    if p_method = 'payroll' then
      if p_starts is null or public.period_end(p_starts) is null or p_starts > public.store_day() then
        raise exception 'INVALID_PERIOD' using errcode = '22023';
      end if;
      if exists (select 1 from public.staff_payroll where profile_id = p_account and starts = p_starts) then
        raise exception 'PERIOD_PAID' using errcode = '22023';
      end if;
      net := coalesce((public.payroll_summary(p_account, p_starts) ->> 'pay')::numeric, 0)
        - coalesce((select sum(amount) from public.staff_debts where profile_id = p_account and starts = p_starts and removed_at is null), 0);
      if round(p_amount, 2) > net then
        raise exception 'MORE_THAN_PAY' using errcode = '22023';
      end if;
    end if;
  end if;
  insert into public.staff_debts (id, profile_id, kind, amount, method, starts, note, created_by, created_by_name)
  values (p_id, p_account, p_kind, round(p_amount, 2), case when p_kind = 'payment' then p_method end, case when p_kind = 'payment' and p_method = 'payroll' then p_starts end,
    nullif(trim(left(p_note, 200)), ''), (select auth.uid()), (select full_name from public.profiles where id = (select auth.uid())));
end;
$$;

-- Quita algo anotado por error. Queda guardado quién lo quitó.
create or replace function public.admin_remove_staff_debt(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  entry public.staff_debts;
begin
  select * into entry from public.staff_debts where id = p_id;
  perform public.require_payroll_admin(entry.profile_id);
  if entry.id is null then
    return;
  end if;
  perform 1 from public.profiles where id = entry.profile_id for no key update;
  select * into entry from public.staff_debts where id = p_id;
  if entry.removed_at is not null then
    return;
  end if;
  if entry.starts is not null and exists (select 1 from public.staff_payroll where profile_id = entry.profile_id and starts = entry.starts) then
    raise exception 'PERIOD_PAID' using errcode = '22023';
  end if;
  if entry.kind <> 'payment' and public.staff_debt_balance(entry.profile_id) < entry.amount then
    raise exception 'ALREADY_PAID_DOWN' using errcode = '22023';
  end if;
  update public.staff_debts set removed_at = now(), removed_by = (select auth.uid()) where id = p_id;
end;
$$;

-- Lo de cada empleado que debe o ha debido, y lo que se le descuenta en esa quincena.
create or replace function public.admin_staff_debts(p_starts date)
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
      'id', person.id, 'name', person.full_name, 'balance', totals.owed - totals.paid, 'from_payroll', totals.from_payroll,
      'can_pay', person.id <> (select auth.uid()), 'entries', totals.entries
    ) order by totals.owed - totals.paid desc, person.full_name), '[]'::jsonb)
    from (
      select profile_id, coalesce(sum(amount) filter (where kind <> 'payment'), 0) as owed, coalesce(sum(amount) filter (where kind = 'payment'), 0) as paid,
        coalesce(sum(amount) filter (where starts = p_starts), 0) as from_payroll,
        jsonb_agg(jsonb_build_object('id', id, 'kind', kind, 'amount', amount, 'method', method, 'starts', starts, 'note', note, 'day', day, 'by', created_by_name) order by created_at desc) as entries
      from public.staff_debts where removed_at is null group by profile_id
    ) totals
    join public.profiles person on person.id = totals.profile_id
  );
end;
$$;

revoke all on function public.staff_debt_balance(uuid) from public, anon, authenticated;
revoke all on function public.admin_add_staff_debt(uuid, uuid, text, numeric, text, date, text), public.admin_remove_staff_debt(uuid), public.admin_staff_debts(date) from public, anon;
grant execute on function public.admin_add_staff_debt(uuid, uuid, text, numeric, text, date, text), public.admin_remove_staff_debt(uuid), public.admin_staff_debts(date) to authenticated;

commit;
notify pgrst, 'reload schema';
select 'LISTO: deudas y abonos de empleados' as resultado;
