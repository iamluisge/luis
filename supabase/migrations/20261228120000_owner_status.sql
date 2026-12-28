-- Winkel: el administrador principal puede poner un pedido en el estado que quiera antes de facturarlo.
-- Va después de 20261228110000_winky_registers.sql. Se puede repetir sin problema.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

-- Facturar, anular, cancelar y revocar facturas siguen con sus propias funciones: mueven dinero y existencias.
create or replace function public.owner_set_order_status(p_order uuid, p_status text, p_packages integer default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  placed public.customer_orders;
begin
  perform public.require_owner();
  select * into placed from public.customer_orders where id = p_order for update;
  if placed.id is null or placed.status not in ('confirmed', 'collecting', 'preparing', 'packed', 'shipped')
    or p_status is null or p_status not in ('reserved', 'confirmed', 'collecting', 'preparing', 'packed') or p_status = placed.status
  then
    raise exception 'WRONG_STATUS' using errcode = '22023';
  end if;
  -- Una transferencia sin revisar se quedaría perdida.
  if exists (select 1 from public.customer_order_payments where order_id = p_order and status = 'submitted') then
    raise exception 'PAYMENT_PENDING' using errcode = '22023';
  end if;

  if p_status = 'packed' then
    if placed.status <> 'shipped' and (p_packages is null or p_packages not between 1 and 200) then
      raise exception 'INVALID_PACKAGES' using errcode = '22023';
    end if;
    update public.customer_orders
    set status = 'packed', packages = case when placed.status = 'shipped' then packages else p_packages end, shipping_info = null
    where id = p_order;
    return;
  end if;

  if p_status = 'reserved' then
    if placed.delivery_method = 'agency' then
      raise exception 'ORDER_PAID' using errcode = '22023';
    end if;
    if exists (select 1 from public.customer_orders where customer_id = placed.customer_id and status = 'reserved') then
      raise exception 'HAS_OPEN_CART' using errcode = '22023';
    end if;
    perform public.take_cart(p_order);
  end if;

  update public.customer_orders
  set status = p_status, packages = null, fragile_sheets = 0, dispatched_at = null, shipping_info = null,
      saved_at = case when p_status = 'reserved' then now() else saved_at end,
      confirmed_at = case when p_status = 'reserved' then null else confirmed_at end,
      assigned_to = case when p_status = 'reserved' then null else assigned_to end,
      assigned_name = case when p_status = 'reserved' then null else assigned_name end,
      created_at = case when p_status = 'reserved' then greatest(created_at, now() - interval '7 days') else created_at end
  where id = p_order;
  -- Las hojas de embalaje anteriores ya no valen, y lo que vuelve a recogerse se pasa otra vez por el lector.
  delete from public.order_packages where order_id = p_order;
  if p_status <> 'preparing' then
    update public.customer_order_items set scanned = 0 where order_id = p_order and scanned > 0;
  end if;
end;
$$;
revoke all on function public.owner_set_order_status(uuid, text, integer) from public, anon;
grant execute on function public.owner_set_order_status(uuid, text, integer) to authenticated;

notify pgrst, 'reload schema';
commit;
select 'LISTO: ya puedes cambiar el estado de tus pedidos' as resultado;
