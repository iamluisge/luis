-- Quitar un producto mientras se empaca, con el código máster, sin salir del pedido.
-- Va después de 20261231000000_missing_goods.sql. Se puede repetir sin problema.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

-- Los cambios de un pedido, sin mirar quién los pide: eso lo revisa cada función que la usa. Es la misma cuenta de siempre.
create or replace function public.apply_order_changes(p_order uuid, p_changes jsonb)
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
revoke all on function public.apply_order_changes(uuid, jsonb) from public, anon, authenticated;

create or replace function public.admin_edit_order(p_order uuid, p_changes jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin']);
  return public.apply_order_changes(p_order, p_changes);
end;
$$;
revoke all on function public.admin_edit_order(uuid, jsonb) from public, anon;
grant execute on function public.admin_edit_order(uuid, jsonb) to authenticated;

alter table public.master_code_uses drop constraint if exists master_code_uses_action_check;
alter table public.master_code_uses add constraint master_code_uses_action_check check (action in ('pack', 'shipping', 'reprint', 'remove'));

-- "p_quantity": cuántas unidades se quitan. Si el código no es, no cambia nada y dice por qué.
create or replace function public.remove_with_master_code(p_order uuid, p_variant uuid, p_quantity integer, p_reason text, p_code text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  line public.customer_order_items;
  answer text;
  result jsonb;
begin
  perform public.require_order_staff(array['admin', 'packer']);
  perform 1 from public.customer_orders where id = p_order and status = 'preparing' for update;
  if not found then raise exception 'WRONG_STATUS' using errcode = '22023'; end if;
  select * into line from public.customer_order_items where order_id = p_order and variant_id = p_variant;
  if line.variant_id is null or p_quantity is null or p_quantity not between 1 and line.quantity then
    raise exception 'INVALID_QUANTITY' using errcode = '22023';
  end if;
  if p_reason is null or p_reason not in ('unavailable', 'damaged', 'mistake', 'customer') then
    raise exception 'INVALID_REASON' using errcode = '22023';
  end if;
  answer := public.use_master_code(p_code, 'remove', p_order, 'Quitó ' || p_quantity || ' × ' || concat_ws(' · ', line.product_name, nullif(line.option_name, '')));
  if answer <> 'ok' then return jsonb_build_object('answer', answer); end if;
  result := public.apply_order_changes(p_order, jsonb_build_array(jsonb_build_object('variant_id', p_variant, 'quantity', line.quantity - p_quantity, 'reason', p_reason)));
  -- Si quita varios seguidos, al cliente le llega un solo aviso con la pre-factura ya completa.
  update public.order_notices set send_after = now() + interval '3 minutes' where order_id = p_order and claimed_at is null;
  return result || jsonb_build_object('answer', 'ok');
end;
$$;

revoke all on function public.remove_with_master_code(uuid, uuid, integer, text, text) from public, anon;
grant execute on function public.remove_with_master_code(uuid, uuid, integer, text, text) to authenticated;

-- El código máster se le pide a la empacadora y a las vendedoras. A los administradores, no.
-- 'ok', 'wrong' o 'blocked'. No lanza un error con el código malo: desharía la anotación del intento.
create or replace function public.use_master_code(p_code text, p_action text, p_order uuid, p_detail text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  who public.profiles;
  worked boolean;
begin
  -- De uno en uno: varios intentos a la vez no se saltan el límite.
  select * into who from public.profiles where id = (select auth.uid()) for update;
  if who.role = 'admin' then
    -- Queda anotado igual, para el historial del pedido.
    insert into public.master_code_uses (user_id, user_name, action, order_id, order_number, worked, detail)
    values (who.id, who.full_name, p_action, p_order, (select number from public.customer_orders where id = p_order), true, 'Sin código, por ser administrador. ' || p_detail);
    return 'ok';
  end if;
  if (
    select count(*) from public.master_code_uses
    where user_id = who.id and not master_code_uses.worked and created_at > now() - interval '15 minutes'
  ) >= 5 then
    return 'blocked';
  end if;
  worked := exists (select 1 from public.master_code where code = trim(p_code));
  insert into public.master_code_uses (user_id, user_name, action, order_id, order_number, worked, detail)
  values (who.id, who.full_name, p_action, p_order, (select number from public.customer_orders where id = p_order), worked, case when worked then p_detail end);
  return case when worked then 'ok' else 'wrong' end;
end;
$$;
revoke all on function public.use_master_code(text, text, uuid, text) from public, anon, authenticated;

-- Configuración es solo del administrador principal: el código máster ya no lo ven los demás.
create or replace function public.owner_master_code()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.require_owner();
  return (
    select jsonb_build_object('code', secret.code, 'changed_at', secret.changed_at, 'uses', (
      select coalesce(jsonb_agg(to_jsonb(recent) order by recent.id desc), '[]'::jsonb) from (
        select id, user_name, action, order_number, worked, detail, created_at
        from public.master_code_uses order by id desc limit 50
      ) recent
    ), 'revoked', (
      select coalesce(jsonb_agg(to_jsonb(past) order by past.id desc), '[]'::jsonb) from (
        select id, order_number, invoice_number, result, reason, cash, settlement_number, created_at
        from public.invoice_revocations order by id desc limit 50
      ) past
    )) from public.master_code secret
  );
end;
$$;

commit;
notify pgrst, 'reload schema';
select 'LISTO: mercancía faltante a los grupos y quitar productos al empacar' as resultado;
