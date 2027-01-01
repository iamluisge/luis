-- La tienda se pone al día sola. Cuando cambia un producto, un precio, una foto o una existencia, la base de datos avisa a las páginas abiertas,
-- y cada página vuelve a pedir solo ese producto. Al cliente que entró con su cuenta se le avisa también cuando cambia su apartado o su pedido.
-- El aviso de la tienda solo dice qué producto cambió; el del cliente, nada más que algo cambió. Nadie puede mandar avisos desde la página.
-- Se puede repetir sin problema. Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

-- Un aviso que no sale nunca detiene una venta.
create or replace function public.tell_store(p_topic text, p_event text, p_payload jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform realtime.send(p_payload, p_event, p_topic, true);
exception when others then
  raise warning 'No salió el aviso a la tienda: %', sqlerrm;
end;
$$;

-- El argumento es la columna que dice el producto; vacío, cambió algo que puede tocar a cualquiera.
create or replace function public.note_store_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  changed_ids text[];
begin
  if not exists (select 1 from changed) then return null; end if;
  if tg_argv[0] <> '' then
    select array_agg(distinct to_jsonb(line) ->> tg_argv[0]) into changed_ids from changed line;
  end if;
  perform public.tell_store('tienda', 'productos', jsonb_build_object(
    'ids', case when cardinality(changed_ids) <= 20 then to_jsonb(changed_ids) end,
    'v', replace(extract(epoch from clock_timestamp())::text, '.', '')));
  return null;
end;
$$;

-- El argumento dice cómo se llega al cliente: por su ficha, por su código o por el pedido.
create or replace function public.note_customer_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner uuid;
begin
  for owner in
    select distinct customer.profile_id
    from (select to_jsonb(line) as data from changed line) as lines
    left join public.customer_orders placed on tg_argv[0] = 'order_id' and placed.id = (lines.data ->> 'order_id')::uuid
    join public.customers customer on customer.id = case tg_argv[0] when 'order_id' then placed.customer_id else (lines.data ->> tg_argv[0])::uuid end
    where customer.profile_id is not null
  loop
    perform public.tell_store('cliente:' || owner, 'cambio', '{}'::jsonb);
  end loop;
  return null;
end;
$$;
revoke all on function public.tell_store(text, text, jsonb), public.note_store_change(), public.note_customer_change() from public, anon, authenticated;

do $$
declare
  part record;
begin
  for part in select * from (values
    ('inventory_products', 'note_store_change', 'id'),
    ('inventory_variants', 'note_store_change', 'product_id'),
    ('inventory_wholesale_tiers', 'note_store_change', 'product_id'),
    ('inventory_variant_images', 'note_store_change', 'product_id'),
    ('product_wholesale_offers', 'note_store_change', 'product_id'),
    ('promotions', 'note_store_change', ''),
    ('promotion_products', 'note_store_change', ''),
    ('customers', 'note_customer_change', 'id'),
    ('customer_orders', 'note_customer_change', 'customer_id'),
    ('customer_credits', 'note_customer_change', 'customer_id'),
    ('customer_points', 'note_customer_change', 'customer_id'),
    ('order_returns', 'note_customer_change', 'customer_id'),
    ('customer_order_items', 'note_customer_change', 'order_id'),
    ('customer_order_payments', 'note_customer_change', 'order_id'),
    ('order_changes', 'note_customer_change', 'order_id')
  ) as parts (name, teller, key) loop
    execute format('drop trigger if exists store_insert on public.%I; drop trigger if exists store_update on public.%1$I; drop trigger if exists store_delete on public.%1$I', part.name);
    execute format('create trigger store_insert after insert on public.%I referencing new table as changed for each statement execute function public.%I(%L)', part.name, part.teller, part.key);
    execute format('create trigger store_update after update on public.%I referencing new table as changed for each statement execute function public.%I(%L)', part.name, part.teller, part.key);
    execute format('create trigger store_delete after delete on public.%I referencing old table as changed for each statement execute function public.%I(%L)', part.name, part.teller, part.key);
  end loop;
end;
$$;

-- Cualquiera escucha los avisos de la tienda; cada cliente, solo los suyos. Sin permiso de escritura, nadie manda avisos falsos.
drop policy if exists "Winkel: escuchar los avisos" on realtime.messages;
create policy "Winkel: escuchar los avisos" on realtime.messages for select to anon, authenticated
  using (extension = 'broadcast' and ((select realtime.topic()) = 'tienda' or (select realtime.topic()) = 'cliente:' || (select auth.uid())));

commit;
notify pgrst, 'reload schema';
select 'LISTO: la tienda se pone al día sola' as resultado;
