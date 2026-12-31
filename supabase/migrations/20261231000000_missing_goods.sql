-- Mercancía faltante: lo que no está en el almacén de Santiago se pide a los grupos de WhatsApp mientras se empaca.
-- Lo de un suplidor con grupo propio va a ese grupo; lo demás, al grupo de la ruta del pedido.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

-- Un suplidor o una ruta está en un solo grupo: por eso es la llave.
create table if not exists public.supply_group_suppliers (
  supplier_id uuid primary key references public.suppliers (id) on delete cascade,
  group_key text not null check (length(group_key) between 2 and 40)
);
create table if not exists public.supply_group_routes (
  route_id uuid primary key references public.delivery_routes (id) on delete cascade,
  group_key text not null check (length(group_key) between 2 and 40)
);
alter table public.supply_group_suppliers enable row level security;
alter table public.supply_group_routes enable row level security;
revoke all on public.supply_group_suppliers, public.supply_group_routes from public, anon, authenticated, service_role;

-- Solo la primera vez, para no deshacer lo que después se cambie en la pantalla.
insert into public.supply_group_routes (route_id, group_key)
select route.id, planned.group_key
from (values
  ('LA ALTAGRACIA 1', 'altagracia'), ('LA ALTAGRACIA 2', 'altagracia'), ('MICHES', 'altagracia'), ('MONTE PLATA', 'altagracia'),
  ('SANTO DOMINGO', 'altagracia'), ('ESTE 1', 'altagracia'), ('ESTE 2', 'altagracia'),
  ('PUERTO PLATA 1', 'puerto-plata'), ('PUERTO PLATA 2', 'puerto-plata'), ('SAMANA', 'puerto-plata'), ('NAGUA', 'puerto-plata'), ('NAGUA ETC', 'puerto-plata'),
  ('LA VEGA 1', 'la-vega'), ('LA VEGA 2', 'la-vega'), ('CIBAO', 'la-vega'),
  ('SUR 1', 'sur'), ('SUR 2', 'sur'), ('SUR 3', 'sur'), ('SUR 4', 'sur'),
  ('SANTIAGO', 'santiago'), ('SANTIAGO 2', 'santiago'),
  ('LINEA NOROESTE 1', 'la-linea'), ('LINEA NOROESTE 2', 'la-linea'), ('MOCA ETC', 'la-linea'), ('SAN FRANCISCO ETC', 'la-linea')
) as planned (name, group_key)
join public.delivery_routes route on route.name = planned.name
where not exists (select 1 from public.supply_group_routes);

-- Lo que ya se pidió al otro almacén y todavía no ha pasado por el lector.
alter table public.customer_order_items add column if not exists requested integer not null default 0 check (requested >= 0);
create or replace function public.settle_requested()
returns trigger language plpgsql set search_path = ''
as $$
begin
  -- Al llegar y pasarla por el lector, o al bajar la cantidad, deja de estar pedida.
  new.requested := least(new.requested, greatest(new.quantity - new.scanned, 0));
  return new;
end;
$$;
revoke all on function public.settle_requested() from public, anon, authenticated;
drop trigger if exists settle_requested on public.customer_order_items;
create trigger settle_requested before update on public.customer_order_items for each row when (new.requested > 0) execute function public.settle_requested();

-- La fila de mensajes: uno por artículo, con su foto y su texto juntos.
create table if not exists public.supply_requests (
  id bigint generated always as identity primary key,
  order_id uuid not null references public.customer_orders (id) on delete cascade,
  variant_id uuid references public.inventory_variants (id) on delete set null,
  name text not null,
  quantity integer not null check (quantity > 0),
  group_key text not null,
  group_name text not null,
  -- El chat del grupo en WhaTicket.
  ticket uuid not null,
  photo text,
  body text not null,
  status text not null default 'waiting' check (status in ('waiting', 'sent', 'failed')),
  attempts integer not null default 0,
  problem text,
  next_at timestamptz not null default now(),
  claimed_at timestamptz,
  queued_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  done_at timestamptz
);
create index if not exists supply_requests_waiting on public.supply_requests (ticket, id) where status = 'waiting';
create index if not exists supply_requests_order on public.supply_requests (order_id);
create index if not exists supply_requests_recent on public.supply_requests (created_at);
alter table public.supply_requests enable row level security;
revoke all on public.supply_requests from public, anon, authenticated, service_role;

-- Lo que falta por pasar y por pedir, y a qué grupo va. No dice el suplidor: solo lo ve la administración.
create or replace function public.supply_missing(p_order uuid)
returns table (variant_id uuid, name text, color text, design text, size text, missing integer, group_key text, reason text, route text, photo text)
language sql stable security definer set search_path = ''
as $$
  select variant.id, product.name, variant.color, variant.design, variant.size, item.quantity - item.scanned - item.requested,
    coalesce(own.group_key, by_route.group_key, 'santiago'),
    case when own.group_key is not null then 'supplier' when by_route.group_key is not null then 'route' else 'store' end,
    case when placed.delivery_method = 'agency' then 'ENVÍO POR AGENCIA' else coalesce(route.name, 'SIN RUTA') end,
    (select picture.storage_path from public.inventory_variant_images picture where picture.product_id = product.id
      -- La foto de su color o diseño; si no tiene, la primera del producto.
      order by (picture.color = coalesce(nullif(variant.color, ''), variant.design)) desc, (picture.color = '') desc, picture.sort_order limit 1)
  from public.customer_order_items item
  join public.customer_orders placed on placed.id = item.order_id
  join public.customers customer on customer.id = placed.customer_id
  join public.inventory_variants variant on variant.id = item.variant_id
  join public.inventory_products product on product.id = variant.product_id
  left join public.inventory_product_costs cost on cost.product_id = product.id
  left join public.supply_group_suppliers own on own.supplier_id = cost.supplier_id
  left join public.delivery_routes route on route.id = case when placed.delivery_address is not null then placed.delivery_route_id else customer.route_id end
  left join public.supply_group_routes by_route on by_route.route_id = route.id and placed.delivery_method <> 'agency'
  where item.order_id = p_order and item.quantity > item.scanned + item.requested
  order by product.name, variant.color, variant.design, variant.size;
$$;
revoke all on function public.supply_missing(uuid) from public, anon, authenticated, service_role;

create or replace function public.supply_plan(p_order uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin', 'packer']);
  return (select coalesce(jsonb_agg(to_jsonb(line)), '[]') from public.supply_missing(p_order) line);
end;
$$;

-- Pone en fila lo que falta de los grupos encontrados y lo marca como pedido, todo junto: nada se pide dos veces.
create or replace function public.queue_supply(p_order uuid, p_groups jsonb, p_by uuid, p_photos text)
returns integer language plpgsql security definer set search_path = ''
as $$
declare
  placed public.customer_orders;
  added integer;
  units integer;
  places text;
begin
  -- La llama el servidor en nombre de quien empaca: el historial lleva su nombre.
  perform set_config('request.jwt.claims', jsonb_build_object('sub', p_by, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', p_by::text, true);
  perform public.require_order_staff(array['admin', 'packer']);
  select * into placed from public.customer_orders where id = p_order and status = 'preparing' for update;
  if placed.id is null then raise exception 'WRONG_STATUS' using errcode = '22023'; end if;
  with line as (
    select missing.*, target.item ->> 'ticket' as ticket, target.item ->> 'name' as group_name
    from public.supply_missing(p_order) missing join jsonb_array_elements(p_groups) as target (item) on target.item ->> 'key' = missing.group_key
  ), queued as (
    insert into public.supply_requests (order_id, variant_id, name, quantity, group_key, group_name, ticket, photo, body, queued_by)
    select p_order, line.variant_id, concat_ws(' · ', line.name, nullif(line.color, ''), nullif(line.design, ''), nullif(line.size, '')), line.missing, line.group_key, line.group_name, line.ticket::uuid,
      p_photos || line.photo,
      concat_ws(E'\n',
        '📦 *PEDIDO N.º ' || placed.number || '* · ' || line.route,
        '',
        '*' || upper(trim(line.name)) || '*',
        'Color: ' || nullif(line.color, ''),
        'Diseño: ' || nullif(line.design, ''),
        'Talla: ' || nullif(line.size, ''),
        '',
        '👉 *' || case line.missing when 1 then 'FALTA: 1 UNIDAD' else 'FALTAN: ' || line.missing || ' UNIDADES' end || '*'),
      p_by
    from line order by line.group_key, line.name, line.color, line.design, line.size
    returning variant_id, quantity, group_name
  ), marked as (
    update public.customer_order_items item set requested = item.requested + queued.quantity
    from queued where item.order_id = p_order and item.variant_id = queued.variant_id
    returning 1
  )
  select count(*), sum(quantity), string_agg(distinct group_name, ', ') into added, units, places from queued;
  if added > 0 then
    perform public.note_order(p_order, 'supply', jsonb_build_object('units', units, 'groups', places));
  end if;
  return added;
end;
$$;

-- Lo próximo que toca. En un mismo grupo sale de uno en uno; en grupos distintos, a la vez. Uno que falla no detiene a los demás.
create or replace function public.claim_supply()
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  line public.supply_requests;
begin
  perform pg_advisory_xact_lock(hashtext('supply_requests'));
  -- Se quedó a medias: no se sabe si salió, y no se repite solo.
  update public.supply_requests set status = 'failed', problem = 'unknown', claimed_at = null where status = 'waiting' and claimed_at < now() - interval '2 minutes';
  select waiting.* into line from public.supply_requests waiting
  where waiting.status = 'waiting' and waiting.claimed_at is null and waiting.next_at <= now()
    and not exists (select 1 from public.supply_requests other where other.ticket = waiting.ticket and (other.status = 'waiting' and other.claimed_at is not null or other.done_at > now() - interval '1 second'))
  order by waiting.id limit 1;
  if line.id is null then
    return jsonb_build_object('state', case when exists (select 1 from public.supply_requests where status = 'waiting') then 'busy' else 'empty' end);
  end if;
  update public.supply_requests set claimed_at = now(), attempts = attempts + 1 where id = line.id;
  return jsonb_build_object('state', 'send', 'id', line.id, 'ticket', line.ticket, 'photo', line.photo, 'body', line.body);
end;
$$;

create or replace function public.finish_supply(p_id bigint, p_result text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  update public.supply_requests set claimed_at = null,
    status = case when p_result = 'sent' then 'sent' when p_result = 'retry' and attempts < 6 then 'waiting' else 'failed' end,
    problem = case when p_result = 'sent' then null when p_result = 'retry' then 'rejected' else p_result end,
    next_at = now() + interval '10 seconds',
    done_at = case when p_result = 'sent' then now() end
  where id = p_id and claimed_at is not null;
end;
$$;
revoke all on function public.queue_supply(uuid, jsonb, uuid, text), public.claim_supply(), public.finish_supply(bigint, text) from public, anon, authenticated;
grant execute on function public.queue_supply(uuid, jsonb, uuid, text), public.claim_supply(), public.finish_supply(bigint, text) to service_role;

-- Cómo va lo de un pedido o, sin pedido, lo de los últimos 3 días y todo lo que no salió.
create or replace function public.supply_state(p_order uuid default null)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin', 'packer']);
  return (select coalesce(jsonb_agg(jsonb_build_object('id', line.id, 'order', line.number, 'name', line.name, 'quantity', line.quantity, 'group', line.group_name,
      'status', line.status, 'problem', line.problem, 'at', line.created_at, 'by', line.full_name, 'photo', line.photo) order by line.id desc), '[]')
    from (
      select request.*, placed.number, who.full_name from public.supply_requests request
      join public.customer_orders placed on placed.id = request.order_id
      left join public.profiles who on who.id = request.queued_by
      where case when p_order is not null then request.order_id = p_order else request.status = 'failed' or request.created_at > now() - interval '3 days' end
      order by (request.status = 'failed') desc, request.id desc limit 300
    ) line);
end;
$$;

-- "again": se manda otra vez. "done": ya salió o ya se avisó de otra forma.
create or replace function public.control_supply(p_id bigint, p_action text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin', 'packer']);
  if p_action = 'again' then
    update public.supply_requests set status = 'waiting', attempts = 0, problem = null, next_at = now() where id = p_id and status = 'failed';
  elsif p_action = 'done' then
    update public.supply_requests set status = 'sent', problem = null, done_at = now() where id = p_id and status = 'failed';
  else
    raise exception 'INVALID_ACTION' using errcode = '22023';
  end if;
end;
$$;

-- Qué suplidores y qué rutas tiene cada grupo.
create or replace function public.supply_groups()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin']);
  return jsonb_build_object(
    'suppliers', (select coalesce(jsonb_agg(jsonb_build_object('id', supplier.id, 'name', supplier.name, 'group', own.group_key) order by supplier.name), '[]')
      from public.suppliers supplier left join public.supply_group_suppliers own on own.supplier_id = supplier.id where supplier.deleted_at is null),
    'routes', (select coalesce(jsonb_agg(jsonb_build_object('id', route.id, 'name', route.name, 'group', own.group_key) order by route.name), '[]')
      from public.delivery_routes route left join public.supply_group_routes own on own.route_id = route.id where route.is_active and route.name <> 'SIN RUTA'));
end;
$$;

-- Lo que ya está en otro grupo no se mueve solo: primero hay que quitarlo de allá.
create or replace function public.save_supply_group(p_group text, p_suppliers uuid[], p_routes uuid[])
returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin']);
  perform pg_advisory_xact_lock(hashtext('supply_groups'));
  if exists (select 1 from public.supply_group_suppliers where supplier_id = any (p_suppliers) and group_key <> p_group)
    or exists (select 1 from public.supply_group_routes where route_id = any (p_routes) and group_key <> p_group)
  then raise exception 'IN_OTHER_GROUP' using errcode = '22023'; end if;
  delete from public.supply_group_suppliers where group_key = p_group and supplier_id <> all (p_suppliers);
  delete from public.supply_group_routes where group_key = p_group and route_id <> all (p_routes);
  insert into public.supply_group_suppliers (supplier_id, group_key) select distinct unnest(p_suppliers), p_group on conflict do nothing;
  insert into public.supply_group_routes (route_id, group_key) select distinct unnest(p_routes), p_group on conflict do nothing;
end;
$$;
revoke all on function public.supply_plan(uuid), public.supply_state(uuid), public.control_supply(bigint, text), public.supply_groups(), public.save_supply_group(text, uuid[], uuid[]) from public, anon;
grant execute on function public.supply_plan(uuid), public.supply_state(uuid), public.control_supply(bigint, text), public.supply_groups(), public.save_supply_group(text, uuid[], uuid[]) to authenticated;

-- Se puede empacar cuando todo pasó por el lector o ya se pidió a los grupos.
create or replace function public.pack_order(p_order uuid, p_packages integer, p_fragile integer default 0)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin', 'packer']);
  if exists (select 1 from public.customer_order_items where order_id = p_order and scanned + requested < quantity) then
    raise exception 'ORDER_INCOMPLETE' using errcode = '22023';
  end if;
  if p_packages is null or p_packages not between 1 and 200 then
    raise exception 'INVALID_PACKAGES' using errcode = '22023';
  end if;
  update public.customer_orders set status = 'packed', packages = p_packages, fragile_sheets = coalesce(p_fragile, 0)
  where id = p_order and status = 'preparing';
  if not found then
    raise exception 'WRONG_STATUS' using errcode = '22023';
  end if;
end;
$$;

-- Cada minuto: si quedó algo por salir, le avisa a la página para que siga.
create or replace function public.supply_tick()
returns void language plpgsql security definer set search_path = ''
as $$
declare
  ping uuid;
begin
  if exists (select 1 from public.supply_requests where status = 'waiting') then
    insert into public.notice_pings default values returning id into ping;
    perform net.http_post(url := 'https://www.winkel.com.do/api/supply/run', body := '{}'::jsonb,
      headers := jsonb_build_object('Content-Type', 'application/json', 'X-Winkel-Ping', ping), timeout_milliseconds := 58000);
  end if;
end;
$$;
revoke all on function public.supply_tick() from public, anon, authenticated;
select cron.schedule('winkel-mercancia-faltante', '* * * * *', 'select public.supply_tick()');

commit;
notify pgrst, 'reload schema';
select 'LISTO: mercancía faltante a los grupos' as resultado;
