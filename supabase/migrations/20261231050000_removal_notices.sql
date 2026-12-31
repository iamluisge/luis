-- Al quitarle algo a un pedido: si es un apartado, el aviso sale enseguida y el cliente lo ve en gris en su carrito hasta que lo elimine.
-- Si ya está confirmado (o más adelante), el aviso sale al minuto, y en ese minuto se puede volver a poner sin que el cliente se entere.
-- También: «Enviar otra vez» en Publicación repite las fotos que WhatsApp rechazó.
-- Va después de 20261231040000_app_blocked.sql. Se puede repetir sin problema.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

-- "by_store": no se agotó, lo quitó la tienda.
alter table public.sold_out_cart_items add column if not exists by_store boolean not null default false;
-- Lo que la vendedora acaba de poner y corrige enseguida no se le cuenta al cliente. "store_base": cuántas tenía antes.
alter table public.customer_order_items add column if not exists store_added_at timestamptz;
alter table public.customer_order_items add column if not exists store_base integer not null default 0;

create or replace function public.sold_out_of(p_customer uuid)
returns setof public.sold_out_cart_items
language sql stable security definer set search_path = ''
as $$
  select gone.* from public.sold_out_cart_items gone
  join public.inventory_variants variant on variant.id = gone.variant_id
  where gone.customer_id = p_customer and gone.kept = 0 and (variant.stock = 0 or gone.by_store) and gone.created_at > now() - interval '9 days'
    and not exists (select 1 from public.customer_orders placed where placed.customer_id = p_customer and placed.status <> 'reserved' and placed.confirmed_at > gone.created_at);
$$;
revoke all on function public.sold_out_of(uuid) from public, anon, authenticated;

create or replace function public.my_sold_out()
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'variant_id', gone.variant_id, 'product_name', gone.product_name, 'option_name', gone.option_name, 'quantity', gone.quantity, 'kept', gone.kept, 'by_store', gone.by_store,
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

-- Sale en la próxima vuelta de la fila, que es cada minuto: si se quitan varios seguidos, van en un solo mensaje.
create or replace function public.tell_cart_loss(p_customer uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  buyer public.customers;
  items text;
  has_gone boolean;
  only_store boolean;
  told timestamptz := (select max(claimed_at) from public.whatsapp_queue where customer_id = p_customer and kind = 'stock' and status in ('sending', 'sent'));
begin
  select * into buyer from public.customers where id = p_customer;
  -- El que estaba por salir se cambia por uno con todo.
  update public.whatsapp_queue set status = 'cancelled', done_at = now() where customer_id = p_customer and kind = 'stock' and status = 'waiting';
  select string_agg(format('• %s × %s%s', gone.quantity,
      concat_ws(' · ', gone.product_name, nullif(nullif(gone.option_name, ''), 'Única opción')),
      case when gone.kept > 0 then format(' (te quedan %s)', gone.kept) else '' end), E'\n' order by gone.created_at, gone.product_name, gone.option_name),
    bool_or(gone.kept = 0), bool_and(gone.by_store)
  into items, has_gone, only_store
  from public.sold_out_cart_items gone where gone.customer_id = p_customer and gone.created_at > coalesce(told, '-infinity');
  if items is null or buyer.phone is null then return; end if;
  insert into public.whatsapp_queue (kind, customer_id, phone, name, body, variables)
  values ('stock', p_customer, buyer.phone, buyer.first_name,
    format(E'Hola, %s. %s\n\n%s\n\n%s\n\n*Winkel*', buyer.first_name,
      case when only_store then 'Retiramos esto de tu apartado:' else 'Se nos agotó algo que tenías apartado y tuvimos que retirarlo:' end, items,
      -- Solo quien tiene cuenta en la página lo ve en su carrito.
      case when has_gone and buyer.profile_id is not null then E'Entra a tu carrito en www.winkel.com.do y elimina lo que sale en gris para poder seguir con tu apartado.\n\n' else '' end
      || case when only_store then 'Si tienes alguna duda, responde a este mensaje.' else 'Disculpa el inconveniente.' end),
    jsonb_build_array(buyer.first_name))
  on conflict do nothing;
end;
$$;
revoke all on function public.tell_cart_loss(uuid) from public, anon, authenticated;

-- La tienda le cambió la cantidad de algo a un apartado. Se llama antes de guardar el cambio.
create or replace function public.note_store_change(p_customer uuid, p_order uuid, p_variant uuid, p_before integer, p_after integer)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  line public.customer_order_items;
  past public.sold_out_cart_items;
  lost integer;
begin
  if p_order is null or p_after >= p_before then return; end if;
  select * into line from public.customer_order_items where order_id = p_order and variant_id = p_variant;
  lost := case when line.store_added_at > now() - interval '10 minutes' then least(p_before, line.store_base) else p_before end - p_after;
  if lost <= 0 then return; end if;
  select * into past from public.sold_out_cart_items where customer_id = p_customer and variant_id = p_variant;
  insert into public.sold_out_cart_items as gone (customer_id, variant_id, product_name, option_name, quantity, kept, by_store)
  values (p_customer, p_variant, line.product_name, line.option_name, lost + case when past.kept = p_before then past.quantity else 0 end, p_after, true)
  on conflict (customer_id, variant_id) do update set quantity = excluded.quantity, kept = excluded.kept, by_store = true, created_at = now();
  perform public.tell_cart_loss(p_customer);
end;
$$;
revoke all on function public.note_store_change(uuid, uuid, uuid, integer, integer) from public, anon, authenticated;

-- La tienda le agregó, o le volvió a poner lo que le había quitado. Se llama después de guardar el cambio.
create or replace function public.note_store_added(p_customer uuid, p_order uuid, p_variant uuid, p_before integer, p_after integer)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  past public.sold_out_cart_items;
begin
  if p_order is null or p_after <= p_before then return; end if;
  select * into past from public.sold_out_cart_items where customer_id = p_customer and variant_id = p_variant and by_store and kept = p_before;
  update public.customer_order_items set
    store_base = case when past.variant_id is not null then least(p_after, past.quantity + past.kept) when store_added_at > now() - interval '10 minutes' then store_base else p_before end,
    store_added_at = now()
  where order_id = p_order and variant_id = p_variant;
  if past.variant_id is null then return; end if;
  if p_after >= past.quantity + past.kept then
    delete from public.sold_out_cart_items where customer_id = p_customer and variant_id = p_variant;
  else
    update public.sold_out_cart_items set quantity = past.quantity + past.kept - p_after, kept = p_after where customer_id = p_customer and variant_id = p_variant;
  end if;
  -- El mensaje que estaba por salir se rehace; si ya no hay nada que contar, no sale.
  perform public.tell_cart_loss(p_customer);
end;
$$;
revoke all on function public.note_store_added(uuid, uuid, uuid, integer, integer) from public, anon, authenticated;

do $$
declare
  change record;
  definition text;
  target oid;
begin
  for change in select * from (values
    ('set_cart_item', '  update public.inventory_variants set stock = stock + previous - p_quantity where id = p_variant;',
      '  if p_customer is not null then perform public.note_store_change(buyer.id, cart.id, p_variant, previous, p_quantity); end if;
  update public.inventory_variants set stock = stock + previous - p_quantity where id = p_variant;'),
    ('set_cart_item', '  if cart.id is not null then
    perform public.price_order(cart.id);',
      '  if p_customer is not null then perform public.note_store_added(buyer.id, cart.id, p_variant, previous, p_quantity); end if;
  if cart.id is not null then
    perform public.price_order(cart.id);'),
    -- Un minuto para arrepentirse, en todos los estados.
    ('apply_order_changes', 'notice := public.add_order_notice(p_order);', 'notice := public.add_order_notice(p_order, ''1 minute'');'),
    ('remove_with_master_code', 'interval ''3 minutes''', 'interval ''1 minute'''),
    -- Lo que WhatsApp rechazó se manda completo otra vez, desde la primera foto.
    ('control_group_posts', 'set status = ''waiting'', attempts = 0, problem = null where status = ''failed''',
      'set step = case when problem = ''undelivered'' then 0 else step end, last_message = case when problem = ''undelivered'' then null else last_message end, status = ''waiting'', attempts = 0, problem = null where status = ''failed''')
  ) as line (name, was, now_is) loop
    select proc.oid into strict target from pg_proc proc where proc.pronamespace = 'public'::regnamespace and proc.proname = change.name;
    definition := replace(pg_get_functiondef(target), E'\r\n', E'\n');
    if position(replace(change.now_is, E'\r\n', E'\n') in definition) = 0 then
      if position(replace(change.was, E'\r\n', E'\n') in definition) = 0 then raise exception '% cambió: hay que revisarla', change.name; end if;
      execute replace(definition, replace(change.was, E'\r\n', E'\n'), replace(change.now_is, E'\r\n', E'\n'));
    end if;
  end loop;
end;
$$;

-- Vuelve a poner lo que se quitó, mientras el aviso no haya salido.
create or replace function public.undo_order_removal(p_order uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  placed public.customer_orders;
  notice uuid;
  gone record;
  wanted jsonb := '[]'::jsonb;
  result jsonb;
begin
  perform public.require_order_staff(array['admin', 'packer']);
  select * into placed from public.customer_orders where id = p_order and status in ('confirmed', 'collecting', 'preparing', 'packed') for update;
  if not found then raise exception 'WRONG_STATUS' using errcode = '22023'; end if;
  select id into notice from public.order_notices where order_id = p_order and claimed_at is null for update;
  for gone in
    select change.variant_id, sum(change.quantity)::integer as net,
      -- Lo que no apareció o estaba dañado no había vuelto a las existencias: se devuelve aquí para poder ponerlo.
      coalesce(sum(-change.quantity) filter (where change.quantity < 0 and change.reason not in ('mistake', 'customer')), 0)::integer as lost
    from public.order_changes change where change.notice_id = notice and change.variant_id is not null
    group by change.variant_id having sum(change.quantity) < 0 order by change.variant_id
  loop
    update public.inventory_variants set stock = stock + least(gone.lost, -gone.net) where id = gone.variant_id;
    wanted := wanted || jsonb_build_object('variant_id', gone.variant_id,
      'quantity', coalesce((select item.quantity from public.customer_order_items item where item.order_id = p_order and item.variant_id = gone.variant_id), 0) - gone.net);
  end loop;
  if jsonb_array_length(wanted) = 0 then raise exception 'TOO_LATE' using errcode = '22023'; end if;
  result := public.apply_order_changes(p_order, wanted);
  if placed.status = 'packed' then
    -- Nunca salió de su caja: queda empacado como estaba.
    update public.customer_order_items set scanned = quantity where order_id = p_order;
    update public.customer_orders set status = 'packed' where id = p_order;
  end if;
  -- Lo quitado y lo vuelto a poner queda en el historial, pero fuera del aviso.
  update public.order_changes change set notice_id = null
  where change.notice_id = notice and change.variant_id in (select (entry ->> 'variant_id')::uuid from jsonb_array_elements(wanted) entry);
  delete from public.order_notices pending where pending.id = notice and pending.kind = 'changed'
    and not exists (select 1 from public.order_changes where notice_id = notice) and not exists (select 1 from public.price_changes where notice_id = notice);
  return result;
end;
$$;
revoke all on function public.undo_order_removal(uuid) from public, anon;
grant execute on function public.undo_order_removal(uuid) to authenticated;

-- De quién es la cuenta de un aviso de la fila, para mandárselo también por correo. Nulo: no compra por la página.
create or replace function public.queue_line_account(p_id bigint)
returns uuid language sql stable security definer set search_path = ''
as $$
  select buyer.profile_id from public.whatsapp_queue line join public.customers buyer on buyer.id = line.customer_id where line.id = p_id;
$$;
revoke all on function public.queue_line_account(bigint) from public, anon, authenticated;
grant execute on function public.queue_line_account(bigint) to service_role;

-- Cada minuto: los avisos de pedidos que ya cumplieron su espera, y lo quitado de un apartado mientras salía otro aviso del mismo cliente.
create or replace function public.order_notice_tick()
returns void language plpgsql security definer set search_path = ''
as $$
declare
  ping uuid;
  waiting uuid;
begin
  for waiting in
    select distinct gone.customer_id from public.sold_out_cart_items gone
    where gone.created_at > now() - interval '1 hour' and not exists (
      select 1 from public.whatsapp_queue line where line.customer_id = gone.customer_id and line.kind = 'stock'
        and (line.status in ('waiting', 'sending') or line.status in ('sent', 'failed') and line.claimed_at >= gone.created_at))
  loop
    perform public.tell_cart_loss(waiting);
  end loop;
  if exists (
    select 1 from public.order_notices where done_at is null and attempts < 5 and created_at > now() - interval '1 day' and send_after <= now()
      and (claimed_at is null or claimed_at < now() - interval '5 minutes')
  ) then
    insert into public.notice_pings default values returning id into ping;
    perform net.http_post(url := 'https://www.winkel.com.do/api/order-notices', body := '{}'::jsonb,
      headers := jsonb_build_object('Content-Type', 'application/json', 'X-Winkel-Ping', ping), timeout_milliseconds := 55000);
  end if;
end;
$$;
revoke all on function public.order_notice_tick() from public, anon, authenticated;
select cron.schedule('winkel-avisos-pedidos', '* * * * *', 'select public.order_notice_tick()');

commit;
notify pgrst, 'reload schema';
select 'LISTO: avisos al quitar mercancía de un pedido' as resultado;
