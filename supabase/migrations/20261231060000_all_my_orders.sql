-- Winkel: el cliente puede ver todos sus pedidos en su cuenta, no solo los últimos 20.
-- La página enseña los más recientes y un botón «Ver más». Se puede repetir sin problema.
begin;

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
      placed.public_token, placed.delivery_date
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
select 'LISTO: el cliente ve todos sus pedidos' as resultado;
