-- Winkel: el delivery avisa que va de camino y el cliente ve en cuánto llega.
-- Solo se guarda la hora estimada: la ubicación del delivery nunca se guarda ni se le muestra a nadie.
-- Va después de 20261228290000_details_after_signing.sql. Se puede repetir sin problema.
begin;

-- Va de camino a un solo cliente a la vez. Si ya iba para allá, solo se pone al día la hora de llegada.
create or replace function public.set_on_way(p_order uuid, p_on boolean, p_minutes integer default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  was timestamptz;
begin
  perform public.require_order_staff(array['delivery']);
  if p_minutes is not null and p_minutes not between 1 and 900 then
    raise exception 'INVALID_MINUTES' using errcode = '22023';
  end if;
  select on_way_at into was from public.customer_orders placed
  where placed.id = p_order and placed.assigned_to = (select auth.uid()) and placed.status = 'packed' and placed.dispatched_at is not null
    and not exists (select 1 from public.delivery_attempts failed where failed.order_id = placed.id and failed.reviewed_at is null)
  for update;
  if not found then
    raise exception 'WRONG_STATUS' using errcode = '22023';
  end if;
  if not p_on then
    update public.customer_orders set on_way_at = null, eta_at = null where id = p_order;
    return;
  end if;
  update public.customer_orders set on_way_at = null, eta_at = null
  where assigned_to = (select auth.uid()) and on_way_at is not null and id <> p_order;
  update public.customer_orders set on_way_at = coalesce(on_way_at, now()), eta_at = coalesce(now() + make_interval(mins => p_minutes), eta_at), deferred_at = null
  where id = p_order;
  if was is null then
    perform public.note_order(p_order, 'on_way', jsonb_build_object('minutes', p_minutes));
  end if;
end;
$$;
revoke all on function public.set_on_way(uuid, boolean, integer) from public, anon;
grant execute on function public.set_on_way(uuid, boolean, integer) to authenticated;

-- Lo que ve el cliente en su cuenta: quién va y a qué hora llega más o menos. Nunca por dónde va.
create or replace function public.my_on_way()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('order_id', placed.id, 'number', placed.number, 'driver', placed.assigned_name, 'eta_at', placed.eta_at) order by placed.on_way_at), '[]'::jsonb)
  from public.customer_orders placed
  join public.customers customer on customer.id = placed.customer_id
  where customer.profile_id = (select auth.uid()) and placed.status = 'packed' and placed.on_way_at > now() - interval '12 hours'
    and not exists (select 1 from public.delivery_attempts failed where failed.order_id = placed.id and failed.reviewed_at is null);
$$;
revoke all on function public.my_on_way() from public, anon;
grant execute on function public.my_on_way() to authenticated;

commit;
notify pgrst, 'reload schema';
select 'LISTO: el delivery puede avisar que va de camino y el cliente ve en cuánto llega' as resultado;
