-- Comisión por ventas: un porcentaje general sobre lo vendido desde el sistema interno. Lo de la página web no suma.
-- Cada porcentaje vale desde una fecha, así lo ya calculado no cambia cuando se pone otro.
-- Va después de 20261230040000_delivery_pay.sql. Se puede repetir sin problema.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

create table if not exists public.commission_rates (
  starts date primary key,
  percent numeric(5, 2) not null check (percent between 0 and 100),
  -- Si también suman los apartados que hace Winky por WhatsApp.
  with_winky boolean not null default false,
  set_by_name text,
  set_at timestamptz not null default now()
);
insert into public.commission_rates (starts, percent) select '2020-01-01', 0.5 where not exists (select 1 from public.commission_rates);
alter table public.commission_rates enable row level security;
revoke all on public.commission_rates from anon, authenticated;

-- Solo el administrador principal lo cambia. Vale desde esa fecha en adelante, por encima de lo que hubiera puesto para después.
create or replace function public.admin_set_commission(p_percent numeric, p_with_winky boolean, p_starts date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (select public.is_main_admin()) then
    raise exception 'OWNER_REQUIRED' using errcode = '42501';
  end if;
  if p_percent is null or p_percent < 0 or p_percent > 100 or p_starts is null or p_with_winky is null
    or p_starts < '2020-01-01' or p_starts > (now() at time zone 'America/Santo_Domingo')::date + 366 then
    raise exception 'INVALID_COMMISSION' using errcode = '22023';
  end if;
  delete from public.commission_rates where starts >= p_starts;
  insert into public.commission_rates (starts, percent, with_winky, set_by_name)
  values (p_starts, round(p_percent, 2), p_with_winky, (select full_name from public.profiles where id = (select auth.uid())));
end;
$$;

-- Las mismas ventas del reporte: entregadas y facturadas, sin el envío, con descuentos, cupones y puntos restados,
-- y con las devoluciones restadas el día en que se recogieron.
create or replace function public.commission_report(p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  since timestamptz := p_from::timestamp at time zone 'America/Santo_Domingo';
  until timestamptz := (p_to + 1)::timestamp at time zone 'America/Santo_Domingo';
begin
  perform public.require_order_staff(array['admin']);
  if p_from is null or p_to is null or p_from > p_to then
    raise exception 'INVALID_DATES' using errcode = '22023';
  end if;
  return (
    with orders as (
      select placed.*, coalesce(placed.collected_at, placed.resolved_at) as sold_at,
        -- Lo que el cliente empezó en la página sigue siendo de la web, aunque después lo siga una vendedora.
        case when placed.source = 'web' or exists (
            select 1 from public.order_history past where past.order_id = placed.id and past.event = 'created' and past.detail ->> 'source' = 'web'
          ) then 'web' when placed.seller_name = 'Winky' then 'winky' else 'store' end as origin
      from public.customer_orders placed
    ),
    invoices as (select * from orders where status in ('received', 'delivered') and invoice_number is not null),
    lines as (
      select invoice.id as order_id, item.variant_id, invoice.origin, invoice.sold_at, item.quantity, item.on_offer,
        invoice.discount, invoice.discount_override, invoice.coupon_discount + invoice.points_used as benefits,
        item.quantity * item.unit_price - coalesce((
          select sum((entry ->> 'amount')::numeric) from jsonb_array_elements(invoice.promotions) entry
          where (entry ->> 'product_id')::uuid = variant.product_id
        ), 0) * item.quantity / sum(item.quantity) over (partition by invoice.id, variant.product_id) as amount
      from invoices invoice
      join public.customer_order_items item on item.order_id = invoice.id
      join public.inventory_variants variant on variant.id = item.variant_id
    ),
    discounted as (
      select order_id, variant_id, origin, sold_at, quantity, benefits, amount - case
        when discount = 0 or (discount_override is null and on_offer) then 0
        else discount * amount / nullif(sum(case when discount_override is null and on_offer then 0 else amount end) over (partition by order_id), 0)
      end as amount
      from lines
    ),
    sold as (
      select order_id, variant_id, origin, sold_at, quantity,
        amount - case when benefits = 0 then 0 else coalesce(benefits * amount / nullif(sum(amount) over (partition by order_id), 0), 0) end as amount
      from discounted
    ),
    moves as (
      select origin, sold_at, sold_at as moment, amount, false as is_return from sold
      union all
      select sold.origin, sold.sold_at, coalesce(asked.collected_at, asked.received_at), -sold.amount * item.collected / sold.quantity, true
      from public.order_returns asked
      join public.order_return_items item on item.return_id = asked.id and item.collected > 0
      join sold on sold.order_id = asked.order_id and sold.variant_id = item.variant_id
      where asked.status in ('collected', 'received')
    ),
    -- Una devolución quita la comisión con el porcentaje que tuvo esa venta.
    period as (
      select move.origin, move.amount, move.is_return, (move.moment at time zone 'America/Santo_Domingo')::date as day, coalesce(rate.percent, 0) as percent,
        move.origin = 'store' or move.origin = 'winky' and coalesce(rate.with_winky, false) as counts
      from moves move
      left join lateral (
        select percent, with_winky from public.commission_rates
        where starts <= (move.sold_at at time zone 'America/Santo_Domingo')::date order by starts desc limit 1
      ) rate on true
      where move.moment >= since and move.moment < until
    )
    select jsonb_build_object(
      'base', coalesce((select round(sum(amount), 2) from period where counts), 0),
      'commission', coalesce((select round(sum(amount * percent / 100), 2) from period where counts), 0),
      'returned', coalesce((select round(-sum(amount), 2) from period where counts and is_return), 0),
      'web', coalesce((select round(sum(amount), 2) from period where origin = 'web'), 0),
      'winky', coalesce((select round(sum(amount), 2) from period where origin = 'winky'), 0),
      'percents', coalesce((select jsonb_agg(distinct percent) from period where counts), '[]'::jsonb),
      'invoices', (
        select count(*) from invoices placed where sold_at >= since and sold_at < until and (origin = 'store' or origin = 'winky' and coalesce((
          select with_winky from public.commission_rates where starts <= (placed.sold_at at time zone 'America/Santo_Domingo')::date order by starts desc limit 1), false))
      ),
      'days', (
        select coalesce(jsonb_agg(jsonb_build_object('day', day, 'base', base, 'commission', commission) order by day desc), '[]'::jsonb)
        from (select day, round(sum(amount), 2) as base, round(sum(amount * percent / 100), 2) as commission from period where counts group by day) daily
      ),
      'pending', (
        select jsonb_build_object('orders', count(*), 'amount', coalesce(sum(total - shipping_cost), 0))
        from orders where origin = 'store' and status in ('confirmed', 'collecting', 'preparing', 'packed', 'shipped')
      ),
      'rate', (
        select jsonb_build_object('percent', percent, 'with_winky', with_winky, 'starts', starts) from public.commission_rates
        where starts <= (now() at time zone 'America/Santo_Domingo')::date order by starts desc limit 1
      ),
      'rates', (select coalesce(jsonb_agg(jsonb_build_object('percent', percent, 'with_winky', with_winky, 'starts', starts, 'by', set_by_name) order by starts desc), '[]'::jsonb) from public.commission_rates)
    )
  );
end;
$$;

revoke all on function public.admin_set_commission(numeric, boolean, date), public.commission_report(date, date) from public, anon;
grant execute on function public.admin_set_commission(numeric, boolean, date), public.commission_report(date, date) to authenticated;

commit;
notify pgrst, 'reload schema';
select 'LISTO: comisión por ventas' as resultado;
