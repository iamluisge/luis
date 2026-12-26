-- Winkel: Winky puede quitar artículos de un apartado, bajar o subir la cantidad y cambiar uno por otro.
-- Va después de 20261226260000_winky_waitlist.sql. Se puede repetir sin problema.
begin;

-- Lo que el cliente de ese teléfono tiene apartado ahora mismo, o nulo si no tiene nada.
create or replace function public.assistant_cart(p_phone text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_agg(jsonb_build_object('variant_id', item.variant_id, 'product', item.product_name, 'option', item.option_name, 'quantity', item.quantity)
    order by item.product_name, item.option_name)
  from public.customer_orders placed
  join public.customers buyer on buyer.id = placed.customer_id
  join public.customer_order_items item on item.order_id = placed.id
  where buyer.phone = p_phone and placed.status = 'reserved'
    and (placed.paid > 0 or placed.created_at > now() - interval '9 days');
$$;

-- Deja cada artículo en la cantidad que dice "p_changes": [{variant_id, quantity}]. Cero lo quita. Lo que se quita vuelve al inventario.
-- Se hace todo o nada. Responde 'ok', 'nothing' (no hay apartado), 'deposit' (quedaría por debajo de lo abonado),
-- 'stock' o 'limit' (con lo que puede llevar) o 'unavailable'.
create or replace function public.assistant_change(p_ticket text, p_phone text, p_changes jsonb, p_handled timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  buyer public.customers;
  cart public.customer_orders;
  change record;
  current_stock integer;
  can_sell boolean;
  previous integer;
  others integer;
  -- El mismo máximo por producto de "set_cart_item" y "lib/limits.ts".
  product_limit constant integer := 24;
begin
  select * into buyer from public.customers where phone = p_phone for update;
  if buyer.id is null or not buyer.is_active or buyer.needs_data then
    raise exception 'CUSTOMER_REQUIRED' using errcode = '22023';
  end if;
  update public.assistant_chats set handled_at = greatest(handled_at, p_handled) where ticket_id = p_ticket;
  select * into cart from public.customer_orders where customer_id = buyer.id and status = 'reserved' for update;
  if cart.id is null then
    return jsonb_build_object('result', 'nothing');
  end if;
  if cart.paid = 0 and cart.created_at <= now() - interval '9 days' then
    perform public.release_order(cart.id, 'expired');
    return jsonb_build_object('result', 'nothing');
  end if;
  perform 1 from public.inventory_variants
  where id in (select (entry ->> 'variant_id')::uuid from jsonb_array_elements(p_changes) entry) order by id for update;

  -- Si algo no se puede, se deshace lo que se haya hecho en este bloque.
  begin
    -- Primero lo que baja: así el máximo por producto se cuenta con lo que queda.
    for change in
      select entered.variant_id, entered.quantity, coalesce(item.quantity, 0) as had
      from jsonb_to_recordset(p_changes) as entered(variant_id uuid, quantity integer)
      left join public.customer_order_items item on item.order_id = cart.id and item.variant_id = entered.variant_id
      order by entered.quantity > coalesce(item.quantity, 0), entered.variant_id
    loop
      if change.quantity is null or change.quantity < 0 then
        raise exception 'WINKY' using detail = jsonb_build_object('result', 'unavailable', 'variant_id', change.variant_id)::text;
      end if;
      previous := change.had;
      continue when change.quantity = previous;
      if change.quantity > previous then
        current_stock := null;
        select variant.stock, not product.needs_data and product.retail_price is not null into current_stock, can_sell
        from public.inventory_variants variant
        join public.inventory_products product on product.id = variant.product_id
        where variant.id = change.variant_id;
        if current_stock is null or can_sell is not true then
          raise exception 'WINKY' using detail = jsonb_build_object('result', 'unavailable', 'variant_id', change.variant_id)::text;
        end if;
        if change.quantity - previous > current_stock then
          raise exception 'WINKY' using detail = jsonb_build_object('result', 'stock', 'variant_id', change.variant_id, 'left', current_stock + previous)::text;
        end if;
        select coalesce(sum(item.quantity), 0) into others
        from public.customer_order_items item
        join public.inventory_variants variant on variant.id = item.variant_id
        where item.order_id = cart.id and item.variant_id <> change.variant_id
          and variant.product_id = (select product_id from public.inventory_variants where id = change.variant_id);
        if others + change.quantity > product_limit then
          raise exception 'WINKY' using detail = jsonb_build_object('result', 'limit', 'variant_id', change.variant_id, 'left', greatest(product_limit - others, 0))::text;
        end if;
      end if;
      update public.inventory_variants set stock = stock + previous - change.quantity where id = change.variant_id;
      if change.quantity = 0 then
        delete from public.customer_order_items where order_id = cart.id and variant_id = change.variant_id;
      else
        insert into public.customer_order_items (order_id, variant_id, product_name, option_name, quantity, unit_price)
        values (cart.id, change.variant_id, '', '', change.quantity, 1)
        on conflict (order_id, variant_id) do update set quantity = excluded.quantity;
      end if;
    end loop;
    if exists (select 1 from public.customer_order_items where order_id = cart.id) then
      perform public.price_order(cart.id);
      if exists (select 1 from public.customer_orders where id = cart.id and paid > 0 and total < paid) then
        raise exception 'WINKY' using detail = '{"result": "deposit"}';
      end if;
    else
      if cart.paid > 0 then
        raise exception 'WINKY' using detail = '{"result": "deposit"}';
      end if;
      delete from public.customer_orders where id = cart.id;
    end if;
  exception when raise_exception then
    declare
      reason text;
    begin
      get stacked diagnostics reason = pg_exception_detail;
      if sqlerrm <> 'WINKY' then
        raise;
      end if;
      return reason::jsonb;
    end;
  end;
  return jsonb_build_object('result', 'ok');
end;
$$;

revoke all on function public.assistant_cart(text), public.assistant_change(text, text, jsonb, timestamptz) from public, anon, authenticated;
grant execute on function public.assistant_cart(text), public.assistant_change(text, text, jsonb, timestamptz) to service_role;

commit;
select 'LISTO: Winky ya puede quitar y cambiar artículos de un apartado' as resultado;
