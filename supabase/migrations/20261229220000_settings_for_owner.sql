-- Configuración es solo del administrador principal. Los demás administradores ahí solo ven el código máster, sin cambiarlo, y la impresora.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

create or replace function public.is_main_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.profiles where id = (select auth.uid()) and is_owner);
$$;
revoke all on function public.is_main_admin() from public, anon;
grant execute on function public.is_main_admin() to authenticated;

-- El código máster: lo ven los administradores; cambiarlo sigue siendo solo del principal.
create or replace function public.owner_master_code()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin']);
  return (
    select jsonb_build_object('code', secret.code, 'changed_at', secret.changed_at, 'uses', (
      select coalesce(jsonb_agg(to_jsonb(recent) order by recent.id desc), '[]'::jsonb) from (
        select id, user_name, action, order_number, worked, detail, created_at
        from public.master_code_uses order by id desc limit 50
      ) recent
    ), 'revoked', (
      select coalesce(jsonb_agg(to_jsonb(past) order by past.id desc), '[]'::jsonb) from (
        select id, order_number, invoice_number, result, reason, cash, settlement_number, created_at
        from public.invoice_revocations order by id desc limit 50
      ) past
    )) from public.master_code secret
  );
end;
$$;

-- La asistente de WhatsApp: las vendedoras la siguen viendo; cambiarla es del principal.
create or replace function public.assistant_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_main_admin() then perform public.require_order_staff(array['seller']); end if;
  return (
    select jsonb_build_object('mode', settings.mode, 'test_phone', settings.test_phone, 'greeting', settings.greeting, 'log', (
      select coalesce(jsonb_agg(to_jsonb(recent) order by recent.created_at desc), '[]'::jsonb) from (
        select entry.id, entry.created_at, entry.phone, entry.kind, entry.detail, placed.number
        from public.assistant_log entry
        left join public.customer_orders placed on placed.id = entry.order_id
        order by entry.created_at desc limit 50
      ) recent
    )) from public.assistant_settings settings
  );
end;
$$;

create or replace function public.set_assistant(p_mode text, p_test_phone text, p_greeting text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_owner();
  update public.assistant_settings set mode = p_mode, test_phone = nullif(p_test_phone, ''), greeting = trim(p_greeting), updated_at = now() where id;
end;
$$;

-- Los problemas reportados, con sus fotos y videos.
create or replace function public.admin_resolve_problem(p_report uuid, p_resolved boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_owner();
  update public.problem_reports
  set resolved_at = case when p_resolved then now() end,
      resolved_by_name = case when p_resolved then (select full_name from public.profiles where id = (select auth.uid())) end
  where id = p_report;
end;
$$;
drop policy if exists "Admins read problem reports" on public.problem_reports;
create policy "Admins read problem reports" on public.problem_reports for select to authenticated using ((select public.is_main_admin()));
drop policy if exists "Admins read report files" on storage.objects;
create policy "Admins read report files" on storage.objects for select to authenticated using (bucket_id = 'problem-reports' and (select public.is_main_admin()));

commit;
notify pgrst, 'reload schema';
select 'LISTO: Configuración solo para el administrador principal' as resultado;
