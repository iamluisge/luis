-- Winkel: el máximo de 24 unidades de un mismo producto por pedido vale para todos, también para administración.
-- Va después de 20261228130000_staff_whatsapp.sql. Se puede repetir sin problema.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

-- Se revisa aquí, en los artículos, para que no se escape por ninguna pantalla. Es el mismo de "lib/limits.ts".
-- Bajar la cantidad siempre se puede, aunque el pedido ya tuviera más de 24.
create or replace function public.limit_product_units()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  units integer;
begin
  if tg_op = 'UPDATE' and new.quantity <= old.quantity then
    return null;
  end if;
  select sum(item.quantity) into units
  from public.customer_order_items item
  join public.inventory_variants variant on variant.id = item.variant_id
  where item.order_id = new.order_id
    and variant.product_id = (select product_id from public.inventory_variants where id = new.variant_id);
  if units > 24 then
    raise exception 'PRODUCT_LIMIT' using errcode = '22023', detail = greatest(24 - (units - new.quantity), 0)::text;
  end if;
  return null;
end;
$$;
revoke all on function public.limit_product_units() from public, anon, authenticated;
drop trigger if exists limit_product_units on public.customer_order_items;
create trigger limit_product_units after insert or update of quantity on public.customer_order_items
for each row execute function public.limit_product_units();

create or replace function public.admin_edit_order(p_order uuid, p_changes jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  placed public.customer_orders;
  edited public.customer_orders;
  change record;
  line public.customer_order_items;
  delta integer;
  notice uuid;
  store_fault boolean := true;
  added boolean := false;
  changed boolean := false;
  old_prices jsonb;
  subtotal numeric;
  regular numeric;
  settled numeric;
  kept jsonb;
  promo numeric;
begin
  perform public.require_order_staff(array['admin']);
  select * into placed from public.customer_orders
  where id = p_order and status in ('confirmed', 'collecting', 'preparing', 'packed') for update;
  if not found then
    raise exception 'WRONG_STATUS' using errcode = '22023';
  end if;
  if exists (select 1 from public.customer_order_payments where order_id = p_order and status = 'submitted') then
    raise exception 'TRANSFER_IN_REVIEW' using errcode = '22023';
  end if;
  select jsonb_object_agg(variant_id, unit_price) into old_prices from public.customer_order_items where order_id = p_order;
  notice := public.add_order_notice(p_order);

  for change in
    select * from jsonb_to_recordset(p_changes) as item(variant_id uuid, quantity integer, reason text)
    -- Primero lo que baja: cambiar un color por otro no puede pasar del máximo a mitad de camino.
    order by item.quantity > coalesce((select own.quantity from public.customer_order_items own where own.order_id = p_order and own.variant_id = item.variant_id), 0), item.variant_id
  loop
    if change.quantity is null or change.quantity not between 0 and 100000 then
      raise exception 'INVALID_QUANTITY' using errcode = '22023';
    end if;
    select * into line from public.customer_order_items where order_id = p_order and variant_id = change.variant_id;
    delta := change.quantity - coalesce(line.quantity, 0);
    continue when delta = 0;
    changed := true;
    if delta > 0 then
      added := true;
      update public.inventory_variants set stock = stock - delta where id = change.variant_id and stock >= delta;
      if not found then
        raise exception 'OUT_OF_STOCK' using errcode = '22023';
      end if;
      -- "price_order" pone el nombre y el precio.
      insert into public.customer_order_items (order_id, variant_id, product_name, option_name, quantity, unit_price)
      select p_order, variant.id, product.name, '', change.quantity, product.retail_price
      from public.inventory_variants variant
      join public.inventory_products product on product.id = variant.product_id
      where variant.id = change.variant_id
      on conflict (order_id, variant_id) do update set quantity = excluded.quantity;
    else
      store_fault := store_fault and change.reason in ('unavailable', 'damaged', 'mistake');
      -- Lo que no apareció o está dañado no se puede volver a vender.
      if change.reason in ('mistake', 'customer') then
        update public.inventory_variants set stock = stock - delta where id = change.variant_id;
      end if;
      if change.quantity = 0 then
        delete from public.customer_order_items where order_id = p_order and variant_id = change.variant_id;
      else
        update public.customer_order_items set scanned = least(scanned, change.quantity), quantity = change.quantity
        where order_id = p_order and variant_id = change.variant_id;
      end if;
    end if;
    insert into public.order_changes (order_id, notice_id, variant_id, product_name, option_name, quantity, reason, created_by_name)
    select p_order, notice, variant.id, product.name,
      concat_ws(' · ', nullif(variant.color, ''), nullif(variant.design, ''), nullif(variant.size, '')),
      delta, case when delta < 0 then change.reason end,
      (select full_name from public.profiles where id = (select auth.uid()))
    from public.inventory_variants variant
    join public.inventory_products product on product.id = variant.product_id
    where variant.id = change.variant_id;
  end loop;
  if not changed then
    raise exception 'NO_CHANGES' using errcode = '22023';
  end if;
  if not exists (select 1 from public.customer_order_items where order_id = p_order) then
    raise exception 'LAST_ITEM' using errcode = '22023';
  end if;

  perform public.price_order(p_order);
  -- Si lo que falta fue por la tienda, el cliente no pierde sus precios, su descuento ni su envío.
  if store_fault then
    update public.customer_order_items
    set unit_price = least(unit_price, coalesce((old_prices ->> variant_id::text)::numeric, unit_price))
    where order_id = p_order;
    select sum(quantity * unit_price), coalesce(sum(quantity * unit_price) filter (where not on_offer), 0)
    into subtotal, regular from public.customer_order_items where order_id = p_order;
    -- El regalo de un combo que la tienda no pudo completar sigue siendo gratis.
    select coalesce(jsonb_agg(entry || jsonb_build_object('units', units, 'missing', 0, 'amount', amount)), '[]'::jsonb),
      coalesce(sum(amount), 0)
    into kept, promo
    from (
      select entry, units, round((entry ->> 'amount')::numeric * units / (entry ->> 'units')::integer, 2) as amount
      from jsonb_array_elements(placed.promotions) entry
      cross join lateral (
        select least((entry ->> 'units')::integer, coalesce(sum(item.quantity), 0)::integer) as units
        from public.customer_order_items item
        join public.inventory_variants variant on variant.id = item.variant_id
        where item.order_id = p_order and variant.product_id = (entry ->> 'product_id')::uuid
      ) still
      where (entry ->> 'units')::integer > 0 and units > 0
    ) gifts;
    update public.customer_orders
    set promotions = kept, promo_discount = promo,
        gift_units = (select coalesce(sum((entry ->> 'units')::integer), 0) from jsonb_array_elements(kept) entry)
    where id = p_order and promo_discount < promo;
    select subtotal - promo_discount, greatest(regular - promo_discount, 0) into subtotal, regular
    from public.customer_orders where id = p_order;
    update public.customer_orders
    set wholesale = wholesale or placed.wholesale,
        shipping_cost = least(shipping_cost, placed.shipping_cost),
        discount = case
          when discount_override is not null then discount
          when placed.discount > 0 or regular >= 10000 then round(regular * 0.05, 2) else 0 end
    where id = p_order;
    perform public.apply_order_benefits(p_order, subtotal, regular, true);
  end if;

  select * into edited from public.customer_orders where id = p_order;
  settled := edited.paid + case when edited.delivery_method = 'agency' then edited.transfer_amount else 0 end;
  -- El envío por agencia se paga antes: lo que se agregue va en un pedido nuevo.
  if edited.delivery_method = 'agency' and edited.total > settled then
    raise exception 'AGENCY_PAID' using errcode = '22023';
  end if;
  update public.customer_orders
  set transfer_amount = case when delivery_method = 'agency' then transfer_amount else least(transfer_amount, greatest(total - paid, 0)) end,
      -- Lo que se agrega a un paquete cerrado hay que leerlo y empacarlo otra vez.
      status = case when status = 'packed' and added then 'preparing' else status end
  where id = p_order;
  return jsonb_build_object('total', edited.total, 'refund', greatest(settled - edited.total, 0), 'repack', placed.status = 'packed' and added);
end;
$$;
revoke all on function public.admin_edit_order(uuid, jsonb) from public, anon;
grant execute on function public.admin_edit_order(uuid, jsonb) to authenticated;

notify pgrst, 'reload schema';
commit;
select 'LISTO: máximo de 24 unidades por producto para todos' as resultado;
