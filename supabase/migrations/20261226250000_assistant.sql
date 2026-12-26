-- Winkel: Winky, el asistente digital de WhatsApp, mira la foto que manda el cliente y le aparta el producto.
-- Empieza apagada: se enciende en Configuración > Winky.
-- Va después de 20261226240000_receipt_details.sql. Se puede repetir sin problema.
begin;

create table if not exists public.assistant_settings (
  id boolean primary key default true check (id),
  -- "test" solo le responde al teléfono de prueba.
  mode text not null default 'off' check (mode in ('off', 'test', 'on')),
  test_phone text check (test_phone ~ '^(809|829|849)[0-9]{7}$'),
  -- Con lo que empieza cada conversación.
  greeting text not null default E'Saludos 🤗\n\nLe asiste Winky, su asistente digital de Winkel 🏬' check (length(trim(greeting)) between 1 and 1000),
  updated_at timestamptz not null default now(),
  check (mode <> 'test' or test_phone is not null)
);
alter table public.assistant_settings alter column greeting set default E'Saludos 🤗\n\nLe asiste Winky, su asistente digital de Winkel 🏬';
insert into public.assistant_settings (id) values (true) on conflict do nothing;
-- Quien ya la instaló tenía otro saludo.
update public.assistant_settings set greeting = default where greeting = '¡Hola! Gracias por escribir a Winkel. 😊';
alter table public.assistant_settings enable row level security;
revoke all on public.assistant_settings from anon, authenticated;

-- Por dónde va cada chat. "items" son los productos reconocidos a los que les falta la cantidad o la opción.
create table if not exists public.assistant_chats (
  ticket_id text primary key,
  last_event_at timestamptz not null default clock_timestamp(),
  busy_until timestamptz,
  handled_at timestamptz,
  items jsonb not null default '[]',
  -- A quien no está registrado se le piden los datos una vez ('asked'). Cuando responde ('answered') sigue una vendedora.
  -- 'person': el cliente pidió hablar con una representante.
  data_state text,
  data_at timestamptz
);
alter table public.assistant_chats drop constraint if exists assistant_chats_data_state_check;
alter table public.assistant_chats add constraint assistant_chats_data_state_check check (data_state in ('asked', 'answered', 'person'));
alter table public.assistant_chats enable row level security;
revoke all on public.assistant_chats from anon, authenticated;

create table if not exists public.assistant_log (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  phone text,
  kind text not null check (kind in ('reserved', 'asked', 'seller')),
  detail text not null,
  order_id uuid references public.customer_orders(id) on delete set null
);
create index if not exists assistant_log_recent_idx on public.assistant_log (created_at desc);
alter table public.assistant_log enable row level security;
revoke all on public.assistant_log from anon, authenticated;

-- Pantalla -------------------------------------------------------------------
create or replace function public.assistant_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin', 'seller']);
  return (
    select jsonb_build_object('mode', settings.mode, 'test_phone', settings.test_phone, 'greeting', settings.greeting, 'log', (
      select coalesce(jsonb_agg(to_jsonb(recent) order by recent.created_at desc), '[]'::jsonb) from (
        select entry.id, entry.created_at, entry.phone, entry.kind, entry.detail, placed.number
        from public.assistant_log entry
        left join public.customer_orders placed on placed.id = entry.order_id
        order by entry.created_at desc limit 50
      ) recent
    )) from public.assistant_settings settings
  );
end;
$$;
revoke all on function public.assistant_status() from public, anon;
grant execute on function public.assistant_status() to authenticated;

create or replace function public.set_assistant(p_mode text, p_test_phone text, p_greeting text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin']);
  update public.assistant_settings set mode = p_mode, test_phone = nullif(p_test_phone, ''), greeting = trim(p_greeting), updated_at = now() where id;
end;
$$;
revoke all on function public.set_assistant(text, text, text) from public, anon;
grant execute on function public.set_assistant(text, text, text) to authenticated;

-- Solo para el servidor -------------------------------------------------------
-- Anota que llegó un mensaje. Devuelve el momento, para saber después si llegó otro, o nulo si está apagada.
create or replace function public.assistant_touch(p_ticket text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  settings public.assistant_settings;
  moment timestamptz;
begin
  select * into settings from public.assistant_settings;
  if settings.mode is null or settings.mode = 'off' then
    return null;
  end if;
  insert into public.assistant_chats as chat (ticket_id) values (p_ticket)
  on conflict (ticket_id) do update set last_event_at = clock_timestamp()
  returning last_event_at into moment;
  return jsonb_build_object('at', moment, 'test_phone', case when settings.mode = 'test' then settings.test_phone end, 'greeting', settings.greeting);
end;
$$;

-- Toma el chat para que dos mensajes seguidos no lo atiendan a la vez.
create or replace function public.assistant_start(p_ticket text, p_at timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  chat public.assistant_chats;
begin
  select * into chat from public.assistant_chats where ticket_id = p_ticket for update;
  if chat.ticket_id is null or chat.last_event_at <> p_at then
    return jsonb_build_object('state', 'newer');
  end if;
  if chat.busy_until > clock_timestamp() then
    return jsonb_build_object('state', 'busy');
  end if;
  update public.assistant_chats set busy_until = clock_timestamp() + interval '70 seconds' where ticket_id = p_ticket;
  return jsonb_build_object('state', 'ready', 'handled_at', chat.handled_at, 'items', chat.items,
    -- Si pasó una semana y nadie lo registró, se le vuelven a pedir. A quien pidió una representante, Winky vuelve a atenderlo a las 12 horas.
    'data_state', case when chat.data_at > now() - case chat.data_state when 'person' then interval '12 hours' else interval '7 days' end then chat.data_state end);
end;
$$;

create or replace function public.assistant_finish(p_ticket text, p_handled timestamptz, p_items jsonb, p_data_state text, p_log jsonb default '[]')
returns void
language sql
security definer
set search_path = ''
as $$
  update public.assistant_chats
  set busy_until = null, handled_at = greatest(handled_at, p_handled), items = p_items,
      data_at = case when p_data_state is distinct from data_state then now() else data_at end, data_state = p_data_state
  where ticket_id = p_ticket;
  insert into public.assistant_log (phone, kind, detail, order_id)
  select entry ->> 'phone', entry ->> 'kind', left(entry ->> 'detail', 500), (entry ->> 'order_id')::uuid
  from jsonb_array_elements(p_log) entry;
$$;

-- Todo lo que la tienda puede vender, también lo que no está en la página web.
create or replace function public.assistant_catalog()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', product.id, 'name', product.name, 'description', left(product.description, 160), 'category', product.category,
    'variants', (
      select jsonb_agg(jsonb_build_object(
        'id', variant.id, 'color', variant.color, 'design', variant.design,
        'name', concat_ws(' · ', nullif(variant.color, ''), nullif(variant.design, ''), nullif(variant.size, '')), 'stock', variant.stock
      ) order by variant.color, variant.design, variant.size)
      from public.inventory_variants variant where variant.product_id = product.id
    ),
    'photos', (
      select coalesce(jsonb_agg(jsonb_build_object('path', image.storage_path, 'color', image.color) order by image.color, image.sort_order), '[]'::jsonb)
      from public.inventory_variant_images image where image.product_id = product.id and image.sort_order = 0
    )
  ) order by product.created_at desc), '[]'::jsonb)
  from public.inventory_products product
  where not product.needs_data and product.retail_price is not null
    and exists (select 1 from public.inventory_variants variant where variant.product_id = product.id);
$$;

-- 'ok', 'new' (no está registrado), 'incomplete' (le faltan datos) o 'blocked'.
create or replace function public.assistant_customer(p_phone text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select jsonb_build_object('name', buyer.first_name, 'state', case
      when not buyer.is_active then 'blocked' when buyer.needs_data then 'incomplete' else 'ok' end,
      'missing', array_remove(array[
        case when buyer.last_name is null then 'Apellido' end, case when buyer.province is null then 'Provincia' end,
        case when buyer.municipality is null then 'Municipio' end, case when buyer.sector is null then 'Sector' end,
        case when buyer.address is null then 'Dirección (calle, número y alguna referencia)' end
      ], null))
    from public.customers buyer where buyer.phone = p_phone
  ), jsonb_build_object('state', 'new'));
$$;

-- Aparta para el cliente de ese teléfono con las mismas reglas de "set_cart_item". Suma a lo que ya tenía.
-- "p_lines" es [{variant_id, quantity}]. Cada línea responde 'ok', 'stock' o 'limit' (con lo que queda) o 'unavailable'.
-- Deja el mensaje como atendido en el mismo paso: si algo falla después, no se aparta dos veces.
create or replace function public.assistant_reserve(p_ticket text, p_phone text, p_lines jsonb, p_handled timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  buyer public.customers;
  cart public.customer_orders;
  line record;
  current_stock integer;
  can_sell boolean;
  others integer;
  -- El mismo máximo por producto de "set_cart_item" y "lib/limits.ts".
  product_limit constant integer := 24;
  results jsonb := '[]'::jsonb;
begin
  select * into buyer from public.customers where phone = p_phone for update;
  if buyer.id is null or not buyer.is_active or buyer.needs_data then
    raise exception 'CUSTOMER_REQUIRED' using errcode = '22023';
  end if;
  update public.assistant_chats set handled_at = greatest(handled_at, p_handled), items = '[]' where ticket_id = p_ticket;
  select * into cart from public.customer_orders where customer_id = buyer.id and status = 'reserved' for update;
  if cart.paid = 0 and cart.created_at <= now() - interval '9 days' then
    perform public.release_order(cart.id, 'expired');
    cart := null;
  end if;

  for line in
    select (entry ->> 'variant_id')::uuid as variant_id, (entry ->> 'quantity')::integer as quantity
    from jsonb_array_elements(p_lines) entry order by 1
  loop
    current_stock := null;
    select variant.stock, not product.needs_data and product.retail_price is not null into current_stock, can_sell
    from public.inventory_variants variant
    join public.inventory_products product on product.id = variant.product_id
    where variant.id = line.variant_id for update of variant;
    if current_stock is null or can_sell is not true or line.quantity is null or line.quantity < 1 then
      results := results || jsonb_build_object('variant_id', line.variant_id, 'result', 'unavailable');
      continue;
    end if;
    select coalesce(sum(item.quantity), 0) into others
    from public.customer_order_items item
    join public.inventory_variants variant on variant.id = item.variant_id
    where item.order_id = cart.id
      and variant.product_id = (select product_id from public.inventory_variants where id = line.variant_id);
    if line.quantity > current_stock then
      results := results || jsonb_build_object('variant_id', line.variant_id, 'result', 'stock', 'left', current_stock);
      continue;
    end if;
    if others + line.quantity > product_limit then
      results := results || jsonb_build_object('variant_id', line.variant_id, 'result', 'limit', 'left', greatest(product_limit - others, 0));
      continue;
    end if;
    if cart.id is null then
      insert into public.customer_orders (customer_id, status, source, seller_name, saved_at)
      values (buyer.id, 'reserved', 'store', 'Winky', now()) returning * into cart;
    end if;
    update public.inventory_variants set stock = stock - line.quantity where id = line.variant_id;
    insert into public.customer_order_items as item (order_id, variant_id, product_name, option_name, quantity, unit_price)
    values (cart.id, line.variant_id, '', '', line.quantity, 1)
    on conflict (order_id, variant_id) do update set quantity = item.quantity + excluded.quantity;
    results := results || jsonb_build_object('variant_id', line.variant_id, 'result', 'ok');
  end loop;

  if cart.id is not null then
    -- Un carrito que empezó en la web pasa a ser de la tienda, igual que con una vendedora.
    update public.customer_orders
    set source = 'store', saved_at = coalesce(saved_at, now()), seller_name = 'Winky'
    where id = cart.id and source = 'web' and results @> '[{"result": "ok"}]';
    perform public.price_order(cart.id);
  end if;
  return jsonb_build_object('results', results, 'order', (
    select jsonb_build_object('id', placed.id, 'number', placed.number, 'total', placed.total, 'units', placed.units,
      'shipping', placed.shipping_cost, 'token', placed.public_token,
      'prices', (select jsonb_object_agg(item.variant_id, item.unit_price) from public.customer_order_items item where item.order_id = placed.id))
    from public.customer_orders placed where placed.id = cart.id
  ));
end;
$$;

revoke all on function public.assistant_touch(text), public.assistant_start(text, timestamptz),
  public.assistant_finish(text, timestamptz, jsonb, text, jsonb), public.assistant_catalog(),
  public.assistant_customer(text), public.assistant_reserve(text, text, jsonb, timestamptz)
  from public, anon, authenticated;
grant execute on function public.assistant_touch(text), public.assistant_start(text, timestamptz),
  public.assistant_finish(text, timestamptz, jsonb, text, jsonb), public.assistant_catalog(),
  public.assistant_customer(text), public.assistant_reserve(text, text, jsonb, timestamptz)
  to service_role;

commit;
select 'LISTO: Winky está instalado. Se enciende en Configuración > Winky' as resultado;
