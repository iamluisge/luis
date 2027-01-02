-- Winky puntos a la vista del cliente: en su pre-factura, en su factura y cuando se los pregunta a Winky por WhatsApp.
-- Va después de 20270102160000_missed_messages.sql. Se puede repetir sin problema.
begin;

-- Los que gana un pedido, igual que "sync_earned_points" al recibirlo.
create or replace function public.order_points(p_order uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'balance', greatest(public.points_balance(placed.customer_id), 0),
    'minimum', public.points_minimum(),
    -- Ya recibido, lo ganado está en su saldo.
    'received', placed.status in ('received', 'delivered'),
    'earns', case when placed.status in ('received', 'delivered')
      then greatest((select coalesce(sum(entry.amount), 0) from public.customer_points entry where entry.order_id = placed.id and entry.kind in ('earned', 'removed')), 0)
      else greatest(floor((placed.total - placed.shipping_cost) / 100), 0) end
  )
  from public.customer_orders placed where placed.id = p_order;
$$;
revoke all on function public.order_points(uuid) from public, anon, authenticated;

-- Para Winky: los que tiene quien escribe y los que vienen en camino. Nulo si no está registrado.
create or replace function public.assistant_points(p_phone text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'balance', greatest(public.points_balance(buyer.id), 0),
    'minimum', public.points_minimum(),
    'coming', (
      select coalesce(sum(greatest(floor((placed.total - placed.shipping_cost) / 100), 0)), 0) from public.customer_orders placed
      where placed.customer_id = buyer.id and placed.status in ('confirmed', 'collecting', 'preparing', 'packed', 'shipped')
    )
  )
  from public.customers buyer where buyer.phone = p_phone and buyer.is_active limit 1;
$$;
revoke all on function public.assistant_points(text) from public, anon, authenticated;
grant execute on function public.assistant_points(text) to service_role;

-- La pre-factura y la factura los llevan. Se le agrega solo ese dato a la función que ya está.
do $add$
declare
  definition text := pg_get_functiondef('public.order_receipt(uuid)'::regprocedure);
  place constant text := '''points_used'', placed.points_used,';
begin
  if position('order_points' in definition) = 0 then
    if position(place in definition) = 0 then
      raise exception 'No se encontró dónde poner los Winky puntos en la pre-factura';
    end if;
    execute replace(definition, place, place || ' ''points'', public.order_points(placed.id),');
  end if;
end;
$add$;

commit;
notify pgrst, 'reload schema';
select 'LISTO: todo quedó instalado, también los Winky puntos en la pre-factura' as resultado;
