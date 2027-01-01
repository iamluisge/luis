-- El panel se pone al día solo. Cada 5 segundos pregunta qué cambió, y solo vuelve a pedir lo que cambió.
-- Aquí se anota, por partes (pedidos, productos, clientes…), que algo cambió: nunca qué ni de quién.
-- Se puede repetir sin problema. Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

create table if not exists public.panel_changes (
  id bigint generated always as identity,
  area text not null,
  change xid8 not null default pg_current_xact_id(),
  at timestamptz not null default now(),
  primary key (area, change)
);
alter table public.panel_changes enable row level security;
revoke all on public.panel_changes from public, anon, authenticated;

-- Una sola nota por operación y por parte. Cada operación pone la suya: ninguna espera por otra.
create or replace function public.note_panel_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from changed) then
    insert into public.panel_changes (area) values (tg_argv[0]) on conflict do nothing;
  end if;
  return null;
end;
$$;

-- Qué hay de nuevo en cada parte. Se cuentan las notas: la de una operación que terminó tarde también se nota.
create or replace function public.panel_pulse()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.profiles where id = (select auth.uid()) and role <> 'customer') then
    raise exception 'STAFF_REQUIRED' using errcode = '42501';
  end if;
  return (select coalesce(jsonb_object_agg(area, mark), '{}'::jsonb)
    from (select area, count(*) || '-' || max(id) as mark from public.panel_changes group by area) as parts);
end;
$$;
revoke all on function public.note_panel_change(), public.panel_pulse() from public, anon, authenticated;
grant execute on function public.panel_pulse() to authenticated;

do $$
declare
  part record;
  name text;
begin
  for part in select * from (values
    ('orders', array['customer_orders', 'customer_order_items', 'customer_order_deposits', 'customer_order_payments', 'order_packages', 'order_changes', 'order_returns', 'order_return_items', 'invoice_revocations', 'supply_requests']),
    ('deliveries', array['delivery_attempts', 'delivery_deposits', 'delivery_dispatches', 'delivery_expenses', 'delivery_settlements']),
    ('products', array['inventory_products', 'inventory_variants', 'inventory_wholesale_tiers', 'inventory_product_costs', 'inventory_variant_images', 'inventory_adjustments', 'purchases', 'promotions', 'promotion_products', 'product_wholesale_offers', 'hidden_seasons']),
    ('customers', array['customers', 'customer_credits', 'customer_points', 'coupons', 'code_deposits']),
    ('messages', array['staff_messages', 'problem_reports', 'product_reviews', 'owner_notices', 'stock_alerts', 'whatsapp_queue', 'assistant_log', 'representative_answers', 'group_posts']),
    ('staff', array['profiles', 'staff_attendance', 'staff_errands', 'staff_pay', 'staff_payroll', 'staff_debts', 'staff_pay_reports', 'staff_remote', 'staff_remote_days', 'attendance_devices', 'commission_rates']),
    ('settings', array['suppliers', 'delivery_routes', 'delivery_route_areas', 'delivery_rates', 'route_days', 'delivery_days', 'bank_accounts', 'expenses', 'recurring_expenses', 'closed_days'])
  ) as parts (area, tables) loop
    foreach name in array part.tables loop
      if to_regclass('public.' || name) is null then
        raise exception 'Falta la tabla %', name;
      end if;
      execute format('drop trigger if exists panel_insert on public.%I; drop trigger if exists panel_update on public.%1$I; drop trigger if exists panel_delete on public.%1$I', name);
      execute format('create trigger panel_insert after insert on public.%I referencing new table as changed for each statement execute function public.note_panel_change(%L)', name, part.area);
      execute format('create trigger panel_update after update on public.%I referencing new table as changed for each statement execute function public.note_panel_change(%L)', name, part.area);
      execute format('create trigger panel_delete after delete on public.%I referencing old table as changed for each statement execute function public.note_panel_change(%L)', name, part.area);
    end loop;
  end loop;
end;
$$;

-- De madrugada se borran las notas viejas.
select cron.schedule('winkel-panel-al-dia', '0 8 * * *', $$delete from public.panel_changes where at < now() - interval '1 day'$$);

commit;
notify pgrst, 'reload schema';
select 'LISTO: el panel se pone al día solo' as resultado;
