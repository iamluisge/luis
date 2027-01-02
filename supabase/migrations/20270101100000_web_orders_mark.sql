-- Los pedidos que hizo el cliente en la página web quedan marcados para siempre, aunque después los toque el personal,
-- y una vez confirmados la tienda no los puede devolver a Apartado. El cliente sí, desde su cuenta, mientras sigan en Confirmado.
-- Se puede repetir sin problema. Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

alter table public.customer_orders add column if not exists from_web boolean not null default false;
grant select (from_web) on public.customer_orders to authenticated;

-- Los de antes: lo dice su historial, o que nadie de la tienda los tomó.
update public.customer_orders placed set from_web = true
where not placed.from_web and (placed.source = 'web' or exists (
  select 1 from public.order_history past where past.order_id = placed.id and past.event = 'created' and past.detail ->> 'source' = 'web'));

create or replace function public.mark_web_order()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.from_web := new.source = 'web';
  elsif new.status = 'reserved' and old.from_web and old.status in ('confirmed', 'collecting', 'preparing', 'packed', 'shipped')
    and coalesce(current_setting('winkel.customer_reopen', true), '') <> new.id::text
  then
    raise exception 'WEB_ORDER' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function public.mark_web_order() from public, anon, authenticated;
drop trigger if exists mark_web_order on public.customer_orders;
create trigger mark_web_order before insert or update of status on public.customer_orders for each row execute function public.mark_web_order();

-- El cliente confirmó por error: vuelve a su carrito, solo si la tienda todavía no lo ha empezado.
-- Sigue contando el mismo tiempo de antes, con al menos 24 horas por delante. La web le dice hasta cuándo.
create or replace function public.reopen_my_order(p_order uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  placed public.customer_orders;
begin
  select * into placed from public.customer_orders
  where id = p_order and customer_id = (select id from public.customers where profile_id = (select auth.uid())) for update;
  if placed.id is null or placed.status <> 'confirmed' or not placed.from_web then
    raise exception 'WRONG_STATUS' using errcode = '22023';
  end if;
  if placed.delivery_method = 'agency' then
    raise exception 'ORDER_PAID' using errcode = '22023';
  end if;
  if exists (select 1 from public.customer_orders where customer_id = placed.customer_id and status = 'reserved') then
    raise exception 'HAS_OPEN_CART' using errcode = '22023';
  end if;
  perform set_config('winkel.customer_reopen', p_order::text, true);
  update public.customer_orders
  set status = 'reserved', saved_at = now(), confirmed_at = null, assigned_to = null, assigned_name = null,
      created_at = greatest(created_at, now() - interval '8 days')
  where id = p_order;
  perform set_config('winkel.customer_reopen', '', true);
end;
$$;
revoke all on function public.reopen_my_order(uuid) from public, anon;
grant execute on function public.reopen_my_order(uuid) to authenticated;

create or replace function public.my_orders()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(to_jsonb(recent) order by recent.number desc), '[]'::jsonb)
  from (
    select placed.id, placed.number, placed.status, placed.units, placed.total, placed.paid, placed.credit_applied, placed.invoice_number, placed.created_at,
      placed.delivery_method, placed.transfer_amount, placed.payment_reason, placed.payment_due_at, placed.shipping_info,
      placed.public_token, placed.delivery_date, placed.from_web
    from public.customer_orders placed
    join public.customers customer on customer.id = placed.customer_id
    where customer.profile_id = (select auth.uid()) and placed.status not in ('expired', 'reserved')
    order by placed.number desc
    limit 500
  ) recent;
$$;
revoke all on function public.my_orders() from public, anon;
grant execute on function public.my_orders() to authenticated;

commit;
notify pgrst, 'reload schema';
select 'LISTO: los pedidos de la web quedan marcados' as resultado;
