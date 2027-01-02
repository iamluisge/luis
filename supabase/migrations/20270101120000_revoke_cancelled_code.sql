-- El administrador principal puede dejar sin efecto la cancelación de un código, sea la primera o la permanente.
-- El cliente vuelve a estar como si nunca se lo hubieran cancelado: sus pedidos cancelados de antes dejan de contar. Se le avisa por WhatsApp.
-- Va después de 20270101110000_only_real_changes.sql. Se puede repetir sin problema.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

-- Cuántos pedidos cancelados tenía al revocarse: esos ya no cuentan para llegar a tres.
alter table public.customers add column if not exists forgiven_orders integer not null default 0;

create or replace function public.admin_revoke_code_cancellation(p_customer uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  buyer public.customers;
begin
  if not public.is_main_admin() then raise exception 'OWNER_REQUIRED' using errcode = '42501'; end if;
  select * into buyer from public.customers where id = p_customer for update;
  if buyer.id is null or buyer.is_active then raise exception 'WRONG_STATUS' using errcode = '22023'; end if;
  -- Ya mandó dinero: primero se confirma o se rechaza ese depósito.
  if exists (select 1 from public.code_deposits where customer_id = buyer.id and status = 'submitted') then
    raise exception 'DEPOSIT_PENDING' using errcode = '22023';
  end if;
  update public.customers
  set is_active = true, permanently_cancelled = false, cancel_reason = null, reactivated_at = null, reactivated_by = null, reactivation_deposit = null,
      forgiven_orders = (select count(*) from public.customer_orders where customer_id = buyer.id and status = 'cancelled'),
      status_changed_at = clock_timestamp(), status_changed_by = (select auth.uid())
  where id = buyer.id;
end;
$$;
revoke all on function public.admin_revoke_code_cancellation(uuid) from public, anon;
grant execute on function public.admin_revoke_code_cancellation(uuid) to authenticated;

-- Los perdonados no cuentan, ni para cancelar el código ni en la alerta de la web.
do $$
declare
  definition text := replace(pg_get_functiondef('public.cancel_code_after_cancelled_orders()'::regprocedure), E'\r\n', E'\n');
  was constant text := 'select count(*) into total from public.customer_orders where customer_id = buyer.id and status = ''cancelled'';';
begin
  if position('forgiven_orders' in definition) = 0 then
    if position(was in definition) = 0 then raise exception 'cancel_code_after_cancelled_orders cambió: hay que revisarla'; end if;
    execute replace(definition, was, was || E'\n  total := greatest(1, total - buyer.forgiven_orders);');
  end if;
end;
$$;
create or replace function public.my_cancelled_orders()
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select case when count(*) = 0 then null else jsonb_build_object(
    'numbers', jsonb_agg(placed.number order by placed.number),
    'total', greatest(1, (select count(*) from public.customer_orders every_one where every_one.customer_id = buyer.id and every_one.status = 'cancelled') - buyer.forgiven_orders)
  ) end
  from public.customers buyer
  join public.order_cancel_notices notice on notice.customer_id = buyer.id and notice.seen_at is null
  join public.customer_orders placed on placed.id = notice.order_id and placed.status = 'cancelled'
  where buyer.profile_id = (select auth.uid()) and buyer.is_active
  group by buyer.id;
$$;

-- Sin fecha de reactivación no hubo depósito: la tienda lo revocó.
create or replace function public.my_code_notice()
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'status', case when buyer.is_active then 'active' when buyer.permanently_cancelled then 'permanent' else 'cancelled' end,
    'revoked', buyer.is_active and buyer.reactivated_at is null,
    'name', buyer.first_name, 'code', buyer.code,
    'deposit', (select sent.status from public.code_deposits sent where sent.customer_id = buyer.id and sent.created_at >= buyer.status_changed_at order by sent.created_at desc limit 1),
    'reason', (select sent.reason from public.code_deposits sent where sent.customer_id = buyer.id and sent.created_at >= buyer.status_changed_at order by sent.created_at desc limit 1))
  from public.customers buyer where buyer.profile_id = (select auth.uid());
$$;

create or replace function public.tell_customer_about_code()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  kind_now constant text := case when new.is_active then 'reactivated' else 'cancelled' end;
  message text;
begin
  -- Lo que estaba por salir y ya no es verdad.
  update public.whatsapp_queue set status = 'cancelled', done_at = now()
  where customer_id = new.id and status = 'waiting' and kind in ('cancelled', 'reactivated');
  if new.phone is null then return null; end if;

  if new.is_active and new.reactivated_at is null then
    message := format(E'✅ *Tu código está activo otra vez*\n\nHola, %s. Revisamos tu caso y dejamos sin efecto la cancelación de tu código *%s*. Ya puedes comprar con normalidad.\n\n*Winkel*', new.first_name, new.code);
  elsif new.is_active then
    message := format(E'✅ *Tu código está activo otra vez*\n\nHola, %s. Confirmamos tu depósito: ya puedes comprar con tu código *%s*.\n\nCuídalo: si otro pedido no se recibe, se cancela para siempre.\n\n*Winkel*', new.first_name, new.code);
  else
    message := format(E'🚨 *Tu código fue cancelado*\n\nHola, %s. Cancelamos tu código *%s* por pedidos no recibidos o compromisos incumplidos.\n\n', new.first_name, new.code)
      || case
        when new.permanently_cancelled then E'Esta cancelación es *definitiva*.'
        -- Solo quien tiene cuenta en la página la necesita para reactivarlo.
        when new.profile_id is not null then E'*Para reactivarlo:* deposita *RD$390* y sube el comprobante en tu cuenta de www.winkel.com.do, o envíalo por aquí.'
        else E'*Para reactivarlo:* deposita *RD$390* y envía el comprobante por aquí.'
      end || E'\n\n*Winkel*';
  end if;
  insert into public.whatsapp_queue (kind, customer_id, phone, name, body, variables)
  values (kind_now, new.id, new.phone, new.first_name, message, jsonb_build_array(new.first_name, new.code))
  on conflict do nothing;
  return null;
end;
$$;

commit;
notify pgrst, 'reload schema';
select 'LISTO: ya puedes revocar la cancelación de un código' as resultado;
