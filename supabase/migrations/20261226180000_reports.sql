-- Reporte de ventas, con el costo y la ganancia de cada artículo, y costo promedio en las compras.
-- Solo administración.
begin;

-- El costo de cada artículo el día en que se vendió: una compra posterior a otro precio no cambia
-- las ganancias ya hechas. Va aparte porque las vendedoras pueden leer los artículos del pedido.
create table public.order_item_costs (
  order_id uuid not null,
  variant_id uuid not null,
  unit_cost numeric(12, 2) not null check (unit_cost > 0),
  primary key (order_id, variant_id),
  foreign key (order_id, variant_id) references public.customer_order_items(order_id, variant_id) on delete cascade
);
alter table public.order_item_costs enable row level security;
revoke all on public.order_item_costs from anon, authenticated;

create function public.save_order_costs()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Al confirmarlo de nuevo valen los costos de ese día; al facturar solo se completa lo agregado después.
  if new.status = 'confirmed' then
    delete from public.order_item_costs where order_id = new.id;
  end if;
  insert into public.order_item_costs (order_id, variant_id, unit_cost)
  select item.order_id, item.variant_id, cost.cost_price
  from public.customer_order_items item
  join public.inventory_variants variant on variant.id = item.variant_id
  join public.inventory_product_costs cost on cost.product_id = variant.product_id
  where item.order_id = new.id
  on conflict (order_id, variant_id) do nothing;
  return new;
end;
$$;
revoke all on function public.save_order_costs() from public, anon, authenticated;
create trigger save_costs_on_sale
  after update on public.customer_orders
  for each row when (new.status is distinct from old.status and new.status in ('confirmed', 'received', 'delivered'))
  execute function public.save_order_costs();

-- Lo facturado entre dos fechas, incluidas. El descuento y los combos se restan del artículo que
-- los causó; el envío no es ganancia y va aparte. Una devolución se resta el día en que se recogió;
-- si el artículo llegó dañado, su costo se pierde.
create function public.sales_report(p_from date, p_to date)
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
    with invoices as (
      select placed.*, coalesce(placed.collected_at, placed.resolved_at) as sold_at
      from public.customer_orders placed
      where placed.status in ('received', 'delivered') and placed.invoice_number is not null
    ),
    lines as (
      select invoice.id as order_id, item.variant_id, variant.product_id, invoice.sold_at, item.quantity, item.on_offer,
        invoice.discount, invoice.discount_override, cost.unit_cost,
        item.quantity * item.unit_price - coalesce((
          select sum((entry ->> 'amount')::numeric) from jsonb_array_elements(invoice.promotions) entry
          where (entry ->> 'product_id')::uuid = variant.product_id
        ), 0) * item.quantity / sum(item.quantity) over (partition by invoice.id, variant.product_id) as amount
      from invoices invoice
      join public.customer_order_items item on item.order_id = invoice.id
      join public.inventory_variants variant on variant.id = item.variant_id
      left join public.order_item_costs cost on cost.order_id = item.order_id and cost.variant_id = item.variant_id
    ),
    -- El 5% automático sale solo de lo que no está en oferta; el descuento a mano, de todo.
    sold as (
      select order_id, variant_id, product_id, sold_at, quantity, unit_cost, amount - case
        when discount = 0 or (discount_override is null and on_offer) then 0
        else discount * amount / nullif(sum(case when discount_override is null and on_offer then 0 else amount end) over (partition by order_id), 0)
      end as amount
      from lines
    ),
    moves as (
      select product_id, sold_at as moment, quantity as units, amount, quantity * unit_cost as cost,
        case when unit_cost is null then quantity else 0 end as without_cost, 0 as returned
      from sold
      union all
      select sold.product_id, coalesce(asked.collected_at, asked.received_at), -item.collected, -sold.amount * item.collected / sold.quantity,
        case when asked.restocked is false then 0 else -item.collected * sold.unit_cost end,
        case when sold.unit_cost is null then -item.collected else 0 end, item.collected
      from public.order_returns asked
      join public.order_return_items item on item.return_id = asked.id and item.collected > 0
      join sold on sold.order_id = asked.order_id and sold.variant_id = item.variant_id
      where asked.status in ('collected', 'received')
    ),
    -- Sin costo conocido no hay ganancia que calcular: se cuenta la venta y se avisa.
    period as (
      select *, (moment at time zone 'America/Santo_Domingo')::date as day,
        case when cost is null then 0 else amount - cost end as profit
      from moves where moment >= since and moment < until
    )
    select jsonb_build_object(
      'invoices', (select count(*) from invoices where sold_at >= since and sold_at < until),
      'shipping', (select coalesce(sum(shipping_cost), 0) from invoices where sold_at >= since and sold_at < until),
      'units', coalesce((select sum(units) from period), 0),
      'returned', coalesce((select sum(returned) from period), 0),
      'amount', coalesce((select round(sum(amount), 2) from period), 0),
      'cost', coalesce((select round(sum(cost), 2) from period), 0),
      'profit', coalesce((select round(sum(profit), 2) from period), 0),
      'without_cost', coalesce((select sum(without_cost) from period), 0),
      -- Lo vendido que todavía va en camino: no entra en el reporte hasta que se entrega.
      'pending', (
        select jsonb_build_object('orders', count(*), 'amount', coalesce(sum(total - shipping_cost), 0))
        from public.customer_orders where status in ('confirmed', 'collecting', 'preparing', 'packed', 'shipped')
      ),
      'days', (
        select coalesce(jsonb_agg(jsonb_build_object('day', day, 'amount', amount, 'cost', cost, 'profit', profit) order by day), '[]'::jsonb)
        from (
          select day, round(sum(amount), 2) as amount, coalesce(round(sum(cost), 2), 0) as cost, round(sum(profit), 2) as profit
          from period group by day
        ) daily
      ),
      'products', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'id', id, 'name', name, 'category', category, 'units', units, 'returned', returned,
          'amount', amount, 'cost', cost, 'profit', profit, 'without_cost', without_cost
        ) order by profit desc, name), '[]'::jsonb)
        from (
          select product.id, product.name, product.category, sum(units) as units, sum(returned) as returned, round(sum(amount), 2) as amount,
            coalesce(round(sum(cost), 2), 0) as cost, round(sum(profit), 2) as profit, sum(without_cost) as without_cost
          from period join public.inventory_products product on product.id = period.product_id
          group by product.id
        ) totals
      )
    )
  );
end;
$$;
revoke all on function public.sales_report(date, date) from public, anon;
grant execute on function public.sales_report(date, date) to authenticated;

-- Costo promedio en las compras --------------------------------------------------------
-- 100 unidades a RD$10 y 50 más a RD$110 cuestan RD$43.33 cada una.
-- Cuentan las disponibles y las de pedidos sin confirmar; las confirmadas ya guardaron su costo.
create function public.units_to_average(p_product uuid)
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin']);
  return (
    select coalesce(sum(stock), 0) from public.inventory_variants where product_id = p_product
  ) + (
    select coalesce(sum(item.quantity), 0) from public.customer_order_items item
    join public.customer_orders placed on placed.id = item.order_id
    join public.inventory_variants variant on variant.id = item.variant_id
    where variant.product_id = p_product and placed.status in ('reserved', 'payment_review', 'payment_rejected')
  );
end;
$$;
revoke all on function public.units_to_average(uuid) from public, anon;
grant execute on function public.units_to_average(uuid) to authenticated;

-- Para poder anular la compra.
alter table public.purchase_items add column previous_cost numeric(12, 2);

create or replace function public.admin_register_purchase(p_supplier uuid, p_invoice text, p_date date, p_items jsonb)
returns text[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_purchase uuid;
  below_cost text[];
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  if not exists (select 1 from public.suppliers where id = p_supplier and is_active) then
    raise exception 'SUPPLIER_REQUIRED' using errcode = '22023';
  end if;
  if p_date is null or p_date > current_date + 1
    or coalesce(jsonb_typeof(p_items), '') <> 'array'
    or jsonb_array_length(p_items) not between 1 and 1000
  then
    raise exception 'INVALID_PURCHASE' using errcode = '22023';
  end if;

  insert into public.purchases (supplier_id, invoice_number, purchased_on, total)
  select p_supplier, nullif(trim(p_invoice), ''), p_date,
    sum((item ->> 'quantity')::integer * (item ->> 'unitCost')::numeric(12, 2))
  from jsonb_array_elements(p_items) as item
  returning id into new_purchase;

  insert into public.purchase_items (purchase_id, variant_id, quantity, unit_cost, previous_cost)
  select new_purchase, variant.id, (item ->> 'quantity')::integer, (item ->> 'unitCost')::numeric, cost.cost_price
  from jsonb_array_elements(p_items) as item
  left join public.inventory_variants variant on variant.id = (item ->> 'variantId')::uuid
  left join public.inventory_product_costs cost on cost.product_id = variant.product_id;

  -- Costo promedio: (lo que había × su costo + lo comprado × el suyo) ÷ todas las unidades.
  update public.inventory_product_costs cost
  set cost_price = greatest(round((cost.cost_price * bought.before + bought.value) / (bought.before + bought.units), 2), 0.01)
  from (
    select lines.product_id, lines.units, lines.value, public.units_to_average(lines.product_id) as before
    from (
      select variant.product_id, sum(item.quantity) as units, sum(item.quantity * item.unit_cost) as value
      from public.purchase_items item
      join public.inventory_variants variant on variant.id = item.variant_id
      where item.purchase_id = new_purchase
      group by variant.product_id
    ) lines
  ) bought
  where cost.product_id = bought.product_id;

  update public.inventory_variants variant
  set stock = variant.stock + item.quantity
  from public.purchase_items item
  where item.purchase_id = new_purchase and item.variant_id = variant.id;

  select coalesce(array_agg(product.name order by product.name), '{}') into below_cost
  from public.inventory_products product
  join public.inventory_product_costs cost on cost.product_id = product.id
  where product.id in (
    select variant.product_id from public.purchase_items item
    join public.inventory_variants variant on variant.id = item.variant_id
    where item.purchase_id = new_purchase
  ) and (
    product.retail_price < cost.cost_price
    or exists (
      select 1 from public.inventory_wholesale_tiers tier
      where tier.product_id = product.id and tier.price < cost.cost_price
    )
  );
  return below_cost;
end;
$$;

create or replace function public.admin_cancel_purchase(p_purchase uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  update public.purchases
  set cancelled_at = now(), cancelled_by = (select auth.uid())
  where id = p_purchase and cancelled_at is null;
  if not found then
    raise exception 'UNKNOWN_PURCHASE' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.purchase_items item
    join public.inventory_variants variant on variant.id = item.variant_id
    where item.purchase_id = p_purchase and variant.stock < item.quantity
  ) then
    raise exception 'STOCK_ALREADY_USED' using errcode = '22023';
  end if;
  -- Saca del promedio lo que esta compra le puso. Si no queda nada más, vuelve el costo de antes.
  update public.inventory_product_costs cost
  set cost_price = case
    when bought.now_units <= bought.units then coalesce(bought.previous_cost, cost.cost_price)
    when cost.cost_price * bought.now_units - bought.value > 0
      then greatest(round((cost.cost_price * bought.now_units - bought.value) / (bought.now_units - bought.units), 2), 0.01)
    else cost.cost_price end
  from (
    select lines.*, public.units_to_average(lines.product_id) as now_units
    from (
      select variant.product_id, sum(item.quantity) as units, sum(item.quantity * item.unit_cost) as value, max(item.previous_cost) as previous_cost
      from public.purchase_items item
      join public.inventory_variants variant on variant.id = item.variant_id
      where item.purchase_id = p_purchase
      group by variant.product_id
    ) lines
  ) bought
  where cost.product_id = bought.product_id;
  update public.inventory_variants variant
  set stock = variant.stock - item.quantity
  from public.purchase_items item
  where item.purchase_id = p_purchase and item.variant_id = variant.id;
end;
$$;

commit;
