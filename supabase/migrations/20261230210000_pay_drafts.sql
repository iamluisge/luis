-- Dejar listo el pago de un empleado sin confirmarlo: cómo se le paga, su comprobante y cuánto se le descuenta de su deuda.
-- Después se confirman y se envían todos juntos. Guardarlo no paga nada ni toca su deuda.
-- Va después de 20261230200000_pay_report_idles.sql. Se puede repetir sin problema.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

create table if not exists public.staff_pay_drafts (
  profile_id uuid not null references public.profiles(id) on delete cascade,
  starts date not null,
  method text not null check (method in ('cash', 'transfer', 'both')),
  -- Vacío en efectivo es "lo exacto".
  cash numeric(12, 2) check (cash >= 0),
  receipt_path text,
  debt numeric(12, 2) not null default 0 check (debt >= 0),
  -- Lo que iba a cobrar al guardarlo: si después cambia su asistencia, se revisa antes de pagar.
  net numeric(12, 2) not null,
  saved_at timestamptz not null default now(),
  saved_by uuid references public.profiles(id) on delete set null,
  primary key (profile_id, starts)
);
alter table public.staff_pay_drafts enable row level security;
revoke all on public.staff_pay_drafts from public, anon, authenticated;

create or replace function public.admin_save_pay(p_account uuid, p_starts date, p_method text, p_cash numeric, p_receipt text, p_debt numeric, p_net numeric)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_payroll_admin(p_account);
  perform 1 from public.profiles where id = p_account for no key update;
  if public.period_end(p_starts) is null or p_starts > public.store_day() or not public.is_on_payroll(p_account) then
    raise exception 'INVALID_PERIOD' using errcode = '22023';
  end if;
  if exists (select 1 from public.staff_payroll where profile_id = p_account and starts = p_starts) then
    raise exception 'PERIOD_PAID' using errcode = '22023';
  end if;
  if p_method is null or p_method not in ('cash', 'transfer', 'both') or p_net is null or p_debt < 0 or p_cash < 0 or p_cash > 10000000
    or p_method = 'transfer' and p_cash is not null or p_method = 'both' and (p_cash is null or p_cash <= 0 or round(p_cash, 2) >= p_net)
    or p_method = 'cash' and p_receipt is not null or p_receipt is not null and p_receipt not like (select auth.uid())::text || '/%'
      and not exists (select 1 from public.staff_pay_drafts where profile_id = p_account and starts = p_starts and receipt_path = p_receipt) then
    raise exception 'INVALID_PAYMENT' using errcode = '22023';
  end if;
  insert into public.staff_pay_drafts (profile_id, starts, method, cash, receipt_path, debt, net, saved_by)
  values (p_account, p_starts, p_method, round(p_cash, 2), p_receipt, round(coalesce(p_debt, 0), 2), round(p_net, 2), (select auth.uid()))
  on conflict (profile_id, starts) do update set method = excluded.method, cash = excluded.cash, receipt_path = excluded.receipt_path, debt = excluded.debt, net = excluded.net, saved_at = now(), saved_by = excluded.saved_by;
end;
$$;

create or replace function public.admin_drop_pay(p_account uuid, p_starts date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_payroll_admin(p_account);
  delete from public.staff_pay_drafts where profile_id = p_account and starts = p_starts;
end;
$$;

-- Al pagarle, lo guardado ya no hace falta. El comprobante guardado sirve aunque lo haya subido otro administrador.
create or replace function public.admin_pay_staff(p_account uuid, p_starts date, p_method text, p_cash numeric, p_receipt text, p_debt numeric, p_debt_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  net numeric;
begin
  perform public.require_payroll_admin(p_account);
  perform 1 from public.profiles where id = p_account for no key update;
  if exists (select 1 from public.staff_payroll where profile_id = p_account and starts = p_starts) then
    return;
  end if;
  if p_method is null or p_method not in ('cash', 'transfer', 'both') or (p_method = 'transfer') <> (p_cash is null) or p_cash < 0 or p_cash > 10000000
    or p_method = 'cash' and p_receipt is not null or p_receipt is not null and p_receipt not like (select auth.uid())::text || '/%'
      and not exists (select 1 from public.staff_pay_drafts where profile_id = p_account and starts = p_starts and receipt_path = p_receipt) then
    raise exception 'INVALID_PAYMENT' using errcode = '22023';
  end if;
  if coalesce(p_debt, 0) > 0 then
    perform public.admin_add_staff_debt(p_debt_id, p_account, 'payment', p_debt, 'payroll', p_starts, null);
  end if;
  perform public.admin_pay_period(p_account, p_starts, true);
  select (summary ->> 'pay')::numeric - coalesce((select sum(amount) from public.staff_debts where profile_id = p_account and starts = p_starts and removed_at is null), 0)
  into net from public.staff_payroll where profile_id = p_account and starts = p_starts;
  if p_method = 'both' and (p_cash <= 0 or round(p_cash, 2) >= net) then
    raise exception 'INVALID_PAYMENT' using errcode = '22023';
  end if;
  update public.staff_payroll set method = p_method, cash = round(p_cash, 2), receipt_path = p_receipt, debt_id = case when p_debt > 0 then p_debt_id end
  where profile_id = p_account and starts = p_starts;
  delete from public.staff_pay_drafts where profile_id = p_account and starts = p_starts;
end;
$$;

-- Lo de siempre, y lo que quedó guardado sin confirmar.
create or replace function public.admin_pay_reports(p_starts date)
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
    select coalesce(jsonb_agg(jsonb_build_object('id', person.id, 'phone', case when person.whatsapp_verified_at is not null then person.whatsapp end, 'sent_at', report.sent_at,
      'method', paid.method, 'cash', paid.cash, 'receipt', paid.receipt_path,
      'draft', case when paid.profile_id is null and draft.profile_id is not null then jsonb_build_object('method', draft.method, 'cash', draft.cash, 'receipt', draft.receipt_path, 'debt', draft.debt, 'net', draft.net, 'saved_at', draft.saved_at) end,
      'idles', (
        select coalesce(jsonb_agg(jsonb_build_object('day', spell.day, 'since', spell.since, 'until', spell.since + spell.minutes * interval '1 minute', 'minutes', spell.minutes, 'rejected', spell.charged) order by spell.since), '[]'::jsonb)
        from (
          select quiet.day, quiet.since, quiet.charged, public.idle_minutes(quiet) as minutes
          from public.staff_idle quiet where quiet.profile_id = person.id and quiet.day between p_starts and public.period_end(p_starts)
        ) spell where spell.minutes > 0
      ))), '[]'::jsonb)
    from public.profiles person
    left join public.staff_pay_reports report on report.profile_id = person.id and report.starts = p_starts
    left join public.staff_payroll paid on paid.profile_id = person.id and paid.starts = p_starts
    left join public.staff_pay_drafts draft on draft.profile_id = person.id and draft.starts = p_starts
    where public.is_on_payroll(person.id) or paid.profile_id is not null
  );
end;
$$;

revoke all on function public.admin_save_pay(uuid, date, text, numeric, text, numeric, numeric), public.admin_drop_pay(uuid, date), public.admin_pay_staff(uuid, date, text, numeric, text, numeric, uuid), public.admin_pay_reports(date) from public, anon;
grant execute on function public.admin_save_pay(uuid, date, text, numeric, text, numeric, numeric), public.admin_drop_pay(uuid, date), public.admin_pay_staff(uuid, date, text, numeric, text, numeric, uuid), public.admin_pay_reports(date) to authenticated;

commit;
notify pgrst, 'reload schema';
select 'LISTO: guardar los pagos y enviarlos todos juntos' as resultado;
