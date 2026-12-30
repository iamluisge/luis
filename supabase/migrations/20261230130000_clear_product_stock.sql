-- «Sacar todo» en Ajustes de inventario: deja un producto en cero, lo quita de los apartados y permite retirarlo de los pedidos.
-- Va después de 20261229230000_stock_adjustments.sql. Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

-- Lo que hay de un producto: existencias, apartados y pedidos que todavía no han salido.
create or replace function public.admin_product_holders(p_product uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'stock', (select coalesce(sum(stock), 0) from public.inventory_variants where product_id = p_product),
    'orders', (
      select coalesce(jsonb_agg(to_jsonb(held) order by held.number), '[]'::jsonb) from (
        select placed.id, placed.number, placed.status, placed.paid, placed.dispatched_at is not null as dispatched,
          concat_ws(' ', customer.first_name, customer.last_name) as name, customer.code, customer.phone,
          sum(item.quantity)::integer as units,
          string_agg(item.quantity || ' × ' || coalesce(nullif(concat_ws(' · ', nullif(variant.color, ''), nullif(variant.design, ''), nullif(variant.size, '')), ''), 'Única opción'), ', ' order by variant.color, variant.design, variant.size) as options,
          -- No lleva nada más.
          not exists (
            select 1 from public.customer_order_items other join public.inventory_variants kind on kind.id = other.variant_id
            where other.order_id = placed.id and kind.product_id <> p_product
          ) as only_this
        from public.customer_order_items item
        join public.inventory_variants variant on variant.id = item.variant_id and variant.product_id = p_product
        join public.customer_orders placed on placed.id = item.order_id
        join public.customers customer on customer.id = placed.customer_id
        where placed.status in ('reserved', 'payment_review', 'payment_rejected', 'confirmed', 'collecting', 'preparing', 'packed')
        group by placed.id, customer.id
      ) held
    )
  );
end;
$$;

-- "p_seen" es lo que se veía en la pantalla: si llegó mercancía mientras tanto, no se saca sin que se sepa.
create or replace function public.admin_clear_product(p_product uuid, p_seen integer, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  why text := trim(coalesce(p_reason, ''));
  who text := (select full_name from public.profiles where id = (select auth.uid()));
  there integer;
  cart record;
  held integer;
  cleared integer := 0;
  units integer := 0;
  kept jsonb := '[]'::jsonb;
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  if length(why) not between 3 and 200 then
    raise exception 'INVALID_ADJUSTMENT' using errcode = '22023';
  end if;
  if not exists (select 1 from public.inventory_products where id = p_product) then
    raise exception 'PRODUCT_NOT_FOUND' using errcode = '22023';
  end if;
  -- El mismo orden de siempre: primero los pedidos y después las existencias.
  perform 1 from public.customer_orders placed
  where placed.status = 'reserved' and exists (
    select 1 from public.customer_order_items item join public.inventory_variants variant on variant.id = item.variant_id
    where item.order_id = placed.id and variant.product_id = p_product
  ) order by placed.id for update;
  perform 1 from public.inventory_variants where product_id = p_product order by id for update;
  select coalesce(sum(stock), 0) into there from public.inventory_variants where product_id = p_product;
  if p_seen is null or there > p_seen then
    raise exception 'STOCK_CHANGED' using errcode = '22023';
  end if;
  insert into public.inventory_adjustments (product_id, variant_id, option_name, previous, stock, reason, user_id, user_name)
  select p_product, id, coalesce(nullif(concat_ws(' · ', nullif(color, ''), nullif(design, ''), nullif(size, '')), ''), 'Única opción'), stock, 0, 'Sacado todo: ' || why, (select auth.uid()), who
  from public.inventory_variants where product_id = p_product and stock > 0;
  update public.inventory_variants set stock = 0 where product_id = p_product and stock > 0;

  -- Lo apartado sale del sistema: no vuelve a las existencias.
  for cart in
    select placed.id, placed.number, placed.paid, concat_ws(' ', customer.first_name, customer.last_name) as name
    from public.customer_orders placed join public.customers customer on customer.id = placed.customer_id
    where placed.status = 'reserved' and exists (
      select 1 from public.customer_order_items item join public.inventory_variants variant on variant.id = item.variant_id
      where item.order_id = placed.id and variant.product_id = p_product
    ) order by placed.id
  loop
    begin
      with gone as (
        delete from public.customer_order_items item using public.inventory_variants variant
        where item.order_id = cart.id and variant.id = item.variant_id and variant.product_id = p_product
        returning item.quantity
      ) select sum(quantity) into held from gone;
      if exists (select 1 from public.customer_order_items where order_id = cart.id) then
        perform public.price_order(cart.id);
        if exists (select 1 from public.customer_orders where id = cart.id and total < paid) then
          raise exception 'BELOW_DEPOSIT' using errcode = '22023';
        end if;
      elsif cart.paid > 0 then
        raise exception 'BELOW_DEPOSIT' using errcode = '22023';
      else
        delete from public.customer_orders where id = cart.id;
      end if;
      cleared := cleared + 1;
      units := units + held;
    exception when sqlstate '22023' then
      -- Ya abonó más de lo que le quedaría: hay dinero que devolver, y eso lo decide una persona.
      kept := kept || jsonb_build_object('number', cart.number, 'name', cart.name, 'paid', cart.paid);
    end;
  end loop;
  if units > 0 then
    insert into public.inventory_adjustments (product_id, option_name, previous, stock, reason, user_id, user_name)
    values (p_product, 'En apartados', units, 0, 'Sacado todo: ' || why, (select auth.uid()), who);
  end if;
  return jsonb_build_object('stock', there, 'carts', cleared, 'cart_units', units, 'kept', kept);
end;
$$;

-- Le retira el producto a un pedido confirmado. Si no lleva nada más, el pedido se anula. Nada vuelve a las existencias.
create or replace function public.admin_pull_product(p_product uuid, p_order uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  placed public.customer_orders;
  wanted jsonb;
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  select * into placed from public.customer_orders where id = p_order and status in ('confirmed', 'collecting', 'preparing', 'packed') for update;
  if not found then
    raise exception 'WRONG_STATUS' using errcode = '22023';
  end if;
  if exists (select 1 from public.customer_order_payments where order_id = p_order and status = 'submitted') then
    raise exception 'TRANSFER_IN_REVIEW' using errcode = '22023';
  end if;
  select jsonb_agg(jsonb_build_object('variant_id', item.variant_id, 'quantity', 0, 'reason', 'unavailable')) into wanted
  from public.customer_order_items item join public.inventory_variants variant on variant.id = item.variant_id
  where item.order_id = p_order and variant.product_id = p_product;
  if wanted is null then
    raise exception 'NO_CHANGES' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.customer_order_items item join public.inventory_variants variant on variant.id = item.variant_id
    where item.order_id = p_order and variant.product_id <> p_product
  ) then
    return public.admin_edit_order(p_order, wanted) || jsonb_build_object('voided', false);
  end if;
  -- «Anulado» y no «Cancelado»: la falta es de la tienda y no cuenta contra el código del cliente.
  perform public.staff_resolve_order(p_order, 'voided');
  update public.inventory_variants variant set stock = variant.stock - item.quantity
  from public.customer_order_items item where item.order_id = p_order and item.variant_id = variant.id;
  return jsonb_build_object('voided', true, 'total', 0, 'refund', placed.paid - placed.credit_applied);
end;
$$;
revoke all on function public.admin_product_holders(uuid), public.admin_clear_product(uuid, integer, text), public.admin_pull_product(uuid, uuid) from public, anon;
grant execute on function public.admin_product_holders(uuid), public.admin_clear_product(uuid, integer, text), public.admin_pull_product(uuid, uuid) to authenticated;

commit;
notify pgrst, 'reload schema';
select 'LISTO: sacar toda la existencia de un producto' as resultado;
