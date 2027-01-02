-- La página solo recibe aviso cuando algo cambió de verdad. Antes, abrir el carrito contaba como un cambio,
-- y el botón «Finalizar pedido» parpadeaba porque el carrito se volvía a pedir una y otra vez.
-- Se puede repetir sin problema. Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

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
  -- Guardar lo mismo que ya había no es un cambio: el carrito calcula sus precios cada vez que se abre.
  if tg_op = 'UPDATE' then
    if not exists (select to_jsonb(line) from changed line except select to_jsonb(line) from before_change line) then return null; end if;
  end if;
  if tg_argv[0] <> '' then
    select array_agg(distinct to_jsonb(line) ->> tg_argv[0]) into changed_ids from changed line;
  end if;
  perform public.tell_store('tienda', 'productos', jsonb_build_object(
    'ids', case when cardinality(changed_ids) <= 20 then to_jsonb(changed_ids) end,
    'v', replace(extract(epoch from clock_timestamp())::text, '.', '')));
  return null;
end;
$$;

create or replace function public.note_customer_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner uuid;
begin
  -- Guardar lo mismo que ya había no es un cambio: el carrito calcula sus precios cada vez que se abre.
  if tg_op = 'UPDATE' then
    if not exists (select to_jsonb(line) from changed line except select to_jsonb(line) from before_change line) then return null; end if;
  end if;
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
    execute format('drop trigger if exists store_update on public.%I', part.name);
    execute format('create trigger store_update after update on public.%I referencing old table as before_change new table as changed for each statement execute function public.%I(%L)', part.name, part.teller, part.key);
  end loop;
end;
$$;

commit;
select 'LISTO: el carrito ya no parpadea' as resultado;
