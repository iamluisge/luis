-- «Ajustar» en Ajustes de inventario: se cuenta todo lo que hay, también lo apartado y lo empacado.
-- Si hay menos de lo que tienen los clientes, se decide a quién se le quita. A quien se le quita de un apartado se le avisa.
-- Va después de 20261230140000_clear_some_variants.sql. Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

-- "kept": cuántas le quedan en el carrito. Con cero está agotado y no lo deja seguir; con más, solo se le cuenta.
alter table public.sold_out_cart_items add column if not exists kept integer not null default 0 check (kept >= 0);

create or replace function public.sold_out_of(p_customer uuid)
returns setof public.sold_out_cart_items
language sql
stable
security definer
set search_path = ''
as $$
  select gone.* from public.sold_out_cart_items gone
  join public.inventory_variants variant on variant.id = gone.variant_id
  where gone.customer_id = p_customer and gone.kept = 0 and variant.stock = 0 and gone.created_at > now() - interval '9 days'
    and not exists (select 1 from public.customer_orders placed where placed.customer_id = p_customer and placed.status <> 'reserved' and placed.confirmed_at > gone.created_at);
$$;
revoke all on function public.sold_out_of(uuid) from public, anon, authenticated;

create or replace function public.my_sold_out()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'variant_id', gone.variant_id, 'product_name', gone.product_name, 'option_name', gone.option_name, 'quantity', gone.quantity, 'kept', gone.kept,
    'photo', (
      select image.storage_path from public.inventory_variant_images image where image.product_id = variant.product_id
      order by image.color = coalesce(nullif(variant.color, ''), variant.design) desc, image.sort_order limit 1
    )
  ) order by gone.created_at, gone.product_name), '[]'::jsonb)
  from public.customers buyer
  cross join lateral (
    select * from public.sold_out_of(buyer.id)
    union all
    -- Le quedan menos, y todavía las tiene en su apartado.
    select less.* from public.sold_out_cart_items less
    where less.customer_id = buyer.id and less.kept > 0 and less.created_at > now() - interval '9 days' and exists (
      select 1 from public.customer_orders cart join public.customer_order_items item on item.order_id = cart.id
      where cart.customer_id = buyer.id and cart.status = 'reserved' and item.variant_id = less.variant_id
    )
  ) gone
  join public.inventory_variants variant on variant.id = gone.variant_id
  where buyer.profile_id = (select auth.uid());
$$;
revoke all on function public.my_sold_out() from public, anon;
grant execute on function public.my_sold_out() to authenticated;

-- El aviso por WhatsApp: sale en la misma fila de los demás, a los 5 minutos por si se corrige o se saca algo más, y de día.
alter table public.whatsapp_queue drop constraint if exists whatsapp_queue_kind_check;
alter table public.whatsapp_queue add constraint whatsapp_queue_kind_check check (kind in ('due', 'route', 'inactive', 'price', 'location', 'cancelled', 'reactivated', 'stock'));

create or replace function public.tell_cart_loss(p_customer uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  buyer public.customers;
  items text;
  has_gone boolean;
  told timestamptz := (select max(claimed_at) from public.whatsapp_queue where customer_id = p_customer and kind = 'stock' and status in ('sending', 'sent'));
  sending timestamptz := now() + interval '5 minutes';
  at_home timestamp;
begin
  select * into buyer from public.customers where id = p_customer;
  -- El que estaba por salir se cambia por uno con todo.
  update public.whatsapp_queue set status = 'cancelled', done_at = now() where customer_id = p_customer and kind = 'stock' and status = 'waiting';
  select string_agg(format('• %s × %s%s', gone.quantity,
      concat_ws(' · ', gone.product_name, nullif(nullif(gone.option_name, ''), 'Única opción')),
      case when gone.kept > 0 then format(' (te quedan %s)', gone.kept) else '' end), E'\n' order by gone.created_at, gone.product_name, gone.option_name),
    bool_or(gone.kept = 0)
  into items, has_gone
  from public.sold_out_cart_items gone where gone.customer_id = p_customer and gone.created_at > coalesce(told, '-infinity');
  if items is null or buyer.phone is null then return; end if;
  at_home := sending at time zone 'America/Santo_Domingo';
  if at_home::time < '08:00' then
    sending := (at_home::date + time '08:00') at time zone 'America/Santo_Domingo';
  elsif at_home::time >= '20:00' then
    sending := (at_home::date + 1 + time '08:00') at time zone 'America/Santo_Domingo';
  end if;
  insert into public.whatsapp_queue (kind, customer_id, phone, name, body, variables, send_after)
  values ('stock', p_customer, buyer.phone, buyer.first_name,
    format(E'Hola, %s. Se nos agotó algo que tenías apartado y tuvimos que retirarlo:\n\n%s\n\n%sDisculpa el inconveniente.\n\n*Winkel*', buyer.first_name, items,
      -- Solo quien tiene cuenta en la página lo ve en su carrito.
      case when has_gone and buyer.profile_id is not null then E'Entra a tu carrito en www.winkel.com.do y elimina lo agotado para poder seguir con tu apartado.\n\n' else '' end),
    jsonb_build_array(buyer.first_name), sending)
  on conflict do nothing;
end;
$$;
revoke all on function public.tell_cart_loss(uuid) from public, anon, authenticated;

-- «Sacar existencia» también avisa, y este aviso va delante de los recordatorios.
do $$
declare
  change record;
  definition text;
  target oid;
begin
  for change in select * from (values
    ('admin_clear_product', 'do update set quantity = excluded.quantity, created_at = now()', 'do update set quantity = excluded.quantity, kept = 0, created_at = now()'),
    ('admin_clear_product', '      units := units + held;', '      units := units + held;
      perform public.tell_cart_loss(cart.customer_id);'),
    ('claim_whatsapp_queue', '(kind in (''cancelled'', ''reactivated'')) desc', '(kind in (''cancelled'', ''reactivated'', ''stock'')) desc')
  ) as line (name, was, now_is) loop
    select proc.oid into strict target from pg_proc proc where proc.pronamespace = 'public'::regnamespace and proc.proname = change.name;
    definition := pg_get_functiondef(target);
    if position(change.now_is in definition) = 0 then
      if position(change.was in definition) = 0 then raise exception '% cambió: hay que revisarla', change.name; end if;
      execute replace(definition, change.was, change.now_is);
    end if;
  end loop;
end;
$$;

-- "p_total": todo lo que se contó en la tienda. "p_was" y "p_held": lo disponible y lo que tenían los clientes en la pantalla.
-- "p_take": [{order, quantity}], a quién se le quita cuando no alcanza. Lo que ya va con el delivery no se cuenta.
create or replace function public.admin_count_stock(p_variant uuid, p_was integer, p_held integer, p_total integer, p_reason text, p_take jsonb default '[]')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  item public.inventory_variants;
  why text := trim(coalesce(p_reason, ''));
  who text := (select full_name from public.profiles where id = (select auth.uid()));
  label text;
  held integer;
  taking integer;
  take record;
  placed public.customer_orders;
  has integer;
  done jsonb;
  refunds jsonb := '[]'::jsonb;
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  if p_total is null or p_total not between 0 and 100000 or length(why) not between 3 and 200 or jsonb_typeof(p_take) is distinct from 'array' then
    raise exception 'INVALID_ADJUSTMENT' using errcode = '22023';
  end if;
  -- El mismo orden de siempre: primero los pedidos y después las existencias.
  perform 1 from public.customer_orders cart
  where cart.status in ('reserved', 'payment_review', 'payment_rejected', 'confirmed', 'collecting', 'preparing', 'packed')
    and exists (select 1 from public.customer_order_items line where line.order_id = cart.id and line.variant_id = p_variant)
  order by cart.id for update;
  select * into item from public.inventory_variants where id = p_variant for update;
  if not found then
    raise exception 'PRODUCT_NOT_FOUND' using errcode = '22023';
  end if;
  select coalesce(sum(line.quantity), 0) into held
  from public.customer_order_items line join public.customer_orders cart on cart.id = line.order_id
  where line.variant_id = p_variant and cart.dispatched_at is null
    and cart.status in ('reserved', 'payment_review', 'payment_rejected', 'confirmed', 'collecting', 'preparing', 'packed');
  if item.stock is distinct from p_was or held is distinct from p_held then
    raise exception 'STOCK_CHANGED' using errcode = '22023';
  end if;
  select coalesce(sum(entry.quantity), 0) into taking from jsonb_to_recordset(p_take) as entry("order" uuid, quantity integer);
  if taking > greatest(held - p_total, 0) or exists (select 1 from jsonb_to_recordset(p_take) as entry("order" uuid, quantity integer) where entry.quantity is null or entry.quantity < 1)
    or (select count(*) <> count(distinct entry."order") from jsonb_to_recordset(p_take) as entry("order" uuid, quantity integer)) then
    raise exception 'INVALID_ADJUSTMENT' using errcode = '22023';
  end if;

  label := coalesce(nullif(concat_ws(' · ', nullif(item.color, ''), nullif(item.design, ''), nullif(item.size, '')), ''), 'Única opción');
  if item.stock <> greatest(p_total - held, 0) then
    update public.inventory_variants set stock = greatest(p_total - held, 0) where id = p_variant;
    insert into public.inventory_adjustments (product_id, variant_id, option_name, previous, stock, reason, user_id, user_name)
    values (item.product_id, item.id, label, item.stock, greatest(p_total - held, 0), why, (select auth.uid()), who);
  end if;
  if taking > 0 then
    insert into public.inventory_adjustments (product_id, variant_id, option_name, previous, stock, reason, user_id, user_name)
    values (item.product_id, item.id, label || ' · En apartados y pedidos', held, held - taking, why, (select auth.uid()), who);
  end if;

  for take in select entry."order" as id, entry.quantity from jsonb_to_recordset(p_take) as entry("order" uuid, quantity integer) order by 1 loop
    select * into placed from public.customer_orders where id = take.id;
    select line.quantity into has from public.customer_order_items line where line.order_id = take.id and line.variant_id = p_variant;
    if has is null or has < take.quantity or placed.dispatched_at is not null or placed.status not in ('reserved', 'confirmed', 'collecting', 'preparing', 'packed') then
      raise exception 'STOCK_CHANGED' using errcode = '22023';
    end if;
    if placed.status = 'reserved' then
      insert into public.sold_out_cart_items as past (customer_id, variant_id, product_name, option_name, quantity, kept)
      select placed.customer_id, p_variant, line.product_name, line.option_name, take.quantity, has - take.quantity
      from public.customer_order_items line where line.order_id = take.id and line.variant_id = p_variant
      -- Si todavía no había visto el anterior, se suman.
      on conflict (customer_id, variant_id) do update
        set quantity = excluded.quantity + case when past.kept = has then past.quantity else 0 end, kept = excluded.kept, created_at = now();
      if has = take.quantity then
        delete from public.customer_order_items where order_id = take.id and variant_id = p_variant;
      else
        update public.customer_order_items set quantity = has - take.quantity where order_id = take.id and variant_id = p_variant;
      end if;
      if exists (select 1 from public.customer_order_items where order_id = take.id) then
        perform public.price_order(take.id);
        if exists (select 1 from public.customer_orders where id = take.id and total < paid) then
          raise exception 'BELOW_DEPOSIT' using errcode = '22023', detail = placed.number::text;
        end if;
      elsif placed.paid > 0 then
        raise exception 'BELOW_DEPOSIT' using errcode = '22023', detail = placed.number::text;
      else
        delete from public.customer_orders where id = take.id;
      end if;
      perform public.tell_cart_loss(placed.customer_id);
    else
      -- A un pedido confirmado le llega su prefactura nueva.
      done := case when has = take.quantity then public.admin_pull_product(item.product_id, take.id, array[p_variant])
        else public.admin_edit_order(take.id, jsonb_build_array(jsonb_build_object('variant_id', p_variant, 'quantity', has - take.quantity, 'reason', 'unavailable'))) end;
      refunds := refunds || jsonb_build_object('number', placed.number, 'packed', placed.status = 'packed', 'voided', coalesce((done ->> 'voided')::boolean, false), 'refund', coalesce((done ->> 'refund')::numeric, 0));
    end if;
  end loop;
  return jsonb_build_object('stock', greatest(p_total - held, 0), 'held', held - taking, 'orders', refunds);
end;
$$;
revoke all on function public.admin_count_stock(uuid, integer, integer, integer, text, jsonb) from public, anon;
grant execute on function public.admin_count_stock(uuid, integer, integer, integer, text, jsonb) to authenticated;

-- Los últimos 100, con su producto y su opción para enseñar la foto.
create or replace function public.admin_stock_adjustments()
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
  return (select coalesce(jsonb_agg(to_jsonb(recent) order by recent.id desc), '[]'::jsonb) from (
    select past.id, past.product_id, past.variant_id, coalesce(product.name, 'Producto eliminado') as name, past.option_name, past.previous, past.stock, past.reason, past.user_name, past.created_at
    from public.inventory_adjustments past left join public.inventory_products product on product.id = past.product_id
    order by past.id desc limit 100
  ) recent);
end;
$$;

commit;
notify pgrst, 'reload schema';
select 'LISTO: ajustar contando lo apartado, con aviso al cliente' as resultado;
