-- El reporte de pago dice también de qué hora a qué hora fue cada rato sin actividad que se descuenta.
-- También permite borrar el WhatsApp de un empleado desde Editar.
-- Va después de 20261230190000_pay_reports.sql. Se puede repetir sin problema.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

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
    where public.is_on_payroll(person.id) or paid.profile_id is not null
  );
end;
$$;
revoke all on function public.admin_pay_reports(date) from public, anon;
grant execute on function public.admin_pay_reports(date) to authenticated;

-- La administración puede borrar el WhatsApp de un empleado.
create or replace function public.admin_set_staff_whatsapp(p_account uuid, p_whatsapp text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me constant uuid := (select auth.uid());
  digits constant text := public.ten_digits(p_whatsapp);
  passed boolean;
begin
  if me is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  -- La cuenta del administrador principal solo la cambia él.
  if exists (select 1 from public.profiles where id = p_account and is_owner and id <> me) then
    raise exception 'OWNER_ONLY' using errcode = '42501';
  end if;
  -- Vacío lo borra. A quien marca asistencia, el sistema se lo vuelve a pedir al entrar.
  if digits is null and coalesce(trim(p_whatsapp), '') <> '' then
    raise exception 'INVALID_WHATSAPP' using errcode = '22023';
  end if;
  if exists (select 1 from public.profiles where whatsapp = digits and whatsapp_verified_at is not null and role <> 'customer' and id <> p_account) then
    raise exception 'WHATSAPP_TAKEN' using errcode = '22023';
  end if;
  passed := exists (select 1 from public.staff_whatsapp_codes where asked_by = me and phone = digits and passed_at > now() - interval '1 hour');
  update public.profiles set whatsapp = digits,
    whatsapp_verified_at = case when passed then now() when whatsapp = digits then whatsapp_verified_at end
  where id = p_account and role <> 'customer';
  if not found then
    raise exception 'ACCOUNT_NOT_ELIGIBLE' using errcode = '22023';
  end if;
end;
$$;


commit;
notify pgrst, 'reload schema';
select 'LISTO: reporte de pago con cada rato sin actividad, y borrar el WhatsApp de un empleado' as resultado;
