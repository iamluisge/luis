-- Pagar la quincena: en efectivo, por transferencia con su comprobante, o parte y parte, descontando lo que el empleado tenga pendiente.
-- Y el reporte de pago de cada uno, enviado a su WhatsApp confirmado, con cuándo se le envió.
-- Va después de 20261230180000_who_is_online.sql. Se puede repetir sin problema.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

create table if not exists public.staff_pay_reports (
  profile_id uuid not null references public.profiles(id) on delete cascade,
  starts date not null,
  sent_at timestamptz not null default now(),
  sent_by uuid references public.profiles(id) on delete set null,
  primary key (profile_id, starts)
);
alter table public.staff_pay_reports enable row level security;
revoke all on public.staff_pay_reports from public, anon, authenticated;

-- Cómo se le pagó. "cash" es lo que se le entregó en efectivo, y "debt_id" el abono que se le descontó al pagarle.
alter table public.staff_payroll add column if not exists method text check (method in ('cash', 'transfer', 'both'));
alter table public.staff_payroll add column if not exists cash numeric(12, 2) check (cash >= 0);
alter table public.staff_payroll add column if not exists receipt_path text;
alter table public.staff_payroll add column if not exists debt_id uuid references public.staff_debts(id) on delete set null;

-- Los comprobantes son privados: solo los ve la administración.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('pay-receipts', 'pay-receipts', false, 5242880, array['image/jpeg']) on conflict (id) do nothing;
drop policy if exists "Admins upload pay receipts" on storage.objects;
create policy "Admins upload pay receipts" on storage.objects for insert to authenticated
  with check (bucket_id = 'pay-receipts' and (select public.has_admin_role()) and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "Admins read pay receipts" on storage.objects;
create policy "Admins read pay receipts" on storage.objects for select to authenticated
  using (bucket_id = 'pay-receipts' and (select public.has_admin_role()));

-- Todo junto o nada: el abono de su deuda y el pago. "p_debt_id" lo pone la página, para que un envío repetido no descuente dos veces.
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
    or p_method = 'cash' and p_receipt is not null or p_receipt is not null and p_receipt not like (select auth.uid())::text || '/%' then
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
end;
$$;

-- Deshacer el pago devuelve también el abono que se le descontó al pagarle.
create or replace function public.admin_undo_pay(p_account uuid, p_starts date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  abono uuid;
begin
  perform public.require_payroll_admin(p_account);
  perform 1 from public.profiles where id = p_account for no key update;
  select debt_id into abono from public.staff_payroll where profile_id = p_account and starts = p_starts;
  perform public.admin_pay_period(p_account, p_starts, false);
  update public.staff_debts set removed_at = now(), removed_by = (select auth.uid()) where id = abono and removed_at is null;
end;
$$;

-- Cómo se le pagó a cada uno esa quincena, a quién se le puede enviar el reporte y a quién ya se le envió.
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
      'method', paid.method, 'cash', paid.cash, 'receipt', paid.receipt_path)), '[]'::jsonb)
    from public.profiles person
    left join public.staff_pay_reports report on report.profile_id = person.id and report.starts = p_starts
    left join public.staff_payroll paid on paid.profile_id = person.id and paid.starts = p_starts
    where public.is_on_payroll(person.id) or paid.profile_id is not null
  );
end;
$$;

-- Aparta el envío: dos toques seguidos no lo mandan dos veces. "before" es para devolverlo si no sale.
create or replace function public.admin_start_pay_report(p_account uuid, p_starts date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  phone text;
  before timestamptz;
begin
  perform public.require_payroll_admin(p_account);
  if public.period_end(p_starts) is null or p_starts > public.store_day() then
    raise exception 'INVALID_PERIOD' using errcode = '22023';
  end if;
  select whatsapp into phone from public.profiles where id = p_account and whatsapp_verified_at is not null and public.is_on_payroll(id) for no key update;
  if phone is null then
    raise exception 'NO_WHATSAPP' using errcode = '22023';
  end if;
  select sent_at into before from public.staff_pay_reports where profile_id = p_account and starts = p_starts;
  if before > now() - interval '1 minute' then
    raise exception 'JUST_SENT' using errcode = '22023';
  end if;
  insert into public.staff_pay_reports (profile_id, starts, sent_by) values (p_account, p_starts, (select auth.uid()))
  on conflict (profile_id, starts) do update set sent_at = now(), sent_by = excluded.sent_by;
  return jsonb_build_object('phone', phone, 'before', before);
end;
$$;

create or replace function public.admin_undo_pay_report(p_account uuid, p_starts date, p_before timestamptz)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_payroll_admin(p_account);
  if p_before is null then
    delete from public.staff_pay_reports where profile_id = p_account and starts = p_starts;
  else
    update public.staff_pay_reports set sent_at = p_before where profile_id = p_account and starts = p_starts;
  end if;
end;
$$;

revoke all on function public.admin_pay_staff(uuid, date, text, numeric, text, numeric, uuid), public.admin_undo_pay(uuid, date) from public, anon;
grant execute on function public.admin_pay_staff(uuid, date, text, numeric, text, numeric, uuid), public.admin_undo_pay(uuid, date) to authenticated;
revoke all on function public.admin_pay_reports(date), public.admin_start_pay_report(uuid, date), public.admin_undo_pay_report(uuid, date, timestamptz) from public, anon;
grant execute on function public.admin_pay_reports(date), public.admin_start_pay_report(uuid, date), public.admin_undo_pay_report(uuid, date, timestamptz) to authenticated;

commit;
notify pgrst, 'reload schema';
select 'LISTO: reportes de pago por WhatsApp' as resultado;
