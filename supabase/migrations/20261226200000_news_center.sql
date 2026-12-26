-- El centro de noticias del personal y la mercancía que hay que reponer.
begin;

-- Lo que hay que reponer. Poca existencia: 5 unidades o menos de un color o talla
-- ("lib/limits.ts"). Se agota rápido: al ritmo de los últimos 14 días le quedan 10 o menos.
create function public.stock_watch()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin', 'seller']);
  return (
    with sold as (
      select item.variant_id, variant.product_id, item.quantity, placed.confirmed_at
      from public.customer_order_items item
      join public.customer_orders placed on placed.id = item.order_id
      join public.inventory_variants variant on variant.id = item.variant_id
      where placed.status in ('confirmed', 'collecting', 'preparing', 'packed', 'shipped', 'received', 'delivered')
        and placed.confirmed_at > now() - interval '14 days'
    ), pace as (
      -- Lo que empezó a venderse hace poco se mide desde su primera venta, con 3 días como mínimo.
      select product_id, sum(quantity) as units,
        sum(quantity) / least(14, greatest(3, extract(epoch from now() - min(confirmed_at)) / 86400)) as per_day
      from sold group by product_id having sum(quantity) >= 5
    ), stocked as (
      select product_id, sum(stock) as stock from public.inventory_variants group by product_id
    )
    select jsonb_build_object(
      'low', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'id', variant.id, 'name', product.name, 'stock', variant.stock,
          'option', concat_ws(' · ', nullif(variant.color, ''), nullif(variant.design, ''), nullif(variant.size, '')),
          'sold', (select coalesce(sum(quantity), 0) from sold where variant_id = variant.id)
        ) order by variant.stock, product.name, variant.color, variant.design, variant.size), '[]'::jsonb)
        from public.inventory_variants variant
        join public.inventory_products product on product.id = variant.product_id
        where not product.needs_data and variant.stock <= 5
          -- Lo que nunca ha entrado ni se ha vendido no está agotado: falta comprarlo.
          and (variant.stock > 0 or exists (select 1 from public.customer_order_items where variant_id = variant.id)
            or exists (select 1 from public.purchase_items where variant_id = variant.id))
      ),
      'fast', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'id', product.id, 'name', product.name, 'stock', stocked.stock, 'sold', pace.units,
          'days', ceil(stocked.stock / pace.per_day)
        ) order by stocked.stock / pace.per_day, product.name), '[]'::jsonb)
        from pace
        join stocked using (product_id)
        join public.inventory_products product on product.id = pace.product_id
        where stocked.stock > 0 and stocked.stock / pace.per_day <= 10
      )
    )
  );
end;
$$;
revoke all on function public.stock_watch() from public, anon;
grant execute on function public.stock_watch() to authenticated;

-- Lo que cada quien ya vio de cada noticia. Si aparece algo nuevo, vuelve a salir sin leer.
create table public.staff_news_seen (
  profile_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (length(kind) <= 40),
  keys text[] not null,
  seen_at timestamptz not null default now(),
  primary key (profile_id, kind)
);
alter table public.staff_news_seen enable row level security;
revoke all on public.staff_news_seen from anon, authenticated;
grant select on public.staff_news_seen to authenticated;
create policy "Staff reads own seen news" on public.staff_news_seen for select to authenticated
  using (profile_id = (select auth.uid()));

-- Todo lo que hay por atender según el puesto: [{"kind", "items": [{"key", "label"}], "unseen"}].
-- Una noticia sin nada pendiente sale con la lista vacía: ya está lista.
create function public.staff_news()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  is_admin boolean := (select public.has_admin_role());
  sells boolean := (select public.has_staff_role(array['admin', 'seller']));
  packs boolean := (select public.has_staff_role(array['admin', 'packer']));
  topics jsonb := '{}'::jsonb;
  watch jsonb;
  today jsonb;
begin
  perform public.require_order_staff(array['admin', 'seller', 'packer', 'delivery']);
  if is_admin then
    topics := topics || jsonb_build_object(
      'payments', (
        select coalesce(jsonb_agg(jsonb_build_object('key', payment.id, 'label', concat('N.º ', placed.number, ' · ', customer.first_name)) order by payment.created_at), '[]'::jsonb)
        from public.customer_order_payments payment
        join public.customer_orders placed on placed.id = payment.order_id
        join public.customers customer on customer.id = placed.customer_id
        where payment.status = 'submitted' and placed.status in ('payment_review', 'packed')
      ),
      'undelivered', (
        select coalesce(jsonb_agg(jsonb_build_object('key', failed.id, 'label', concat('N.º ', placed.number, ' · ', customer.first_name)) order by failed.created_at), '[]'::jsonb)
        from public.delivery_attempts failed
        join public.customer_orders placed on placed.id = failed.order_id
        join public.customers customer on customer.id = placed.customer_id
        where failed.reviewed_at is null
      ),
      'settlements', (
        select coalesce(jsonb_agg(jsonb_build_object('key', placed.id, 'label', concat('N.º ', placed.number, ' · ', placed.assigned_name)) order by placed.collected_at), '[]'::jsonb)
        from public.customer_orders placed
        where placed.collected_at is not null and placed.settlement_id is null and placed.status in ('received', 'delivered')
      ),
      'returns', (
        select coalesce(jsonb_agg(jsonb_build_object('key', asked.id, 'label', concat('N.º ', asked.number, ' · ', customer.first_name)) order by asked.collected_at), '[]'::jsonb)
        from public.order_returns asked
        join public.customers customer on customer.id = asked.customer_id
        where asked.status = 'collected'
      )
    );
  end if;
  if sells then
    watch := public.stock_watch();
    today := public.preparing_today();
    topics := topics || jsonb_build_object(
      'due', (
        select coalesce(jsonb_agg(jsonb_build_object('key', placed ->> 'order_id', 'label', concat('N.º ', placed ->> 'number', ' · ', placed ->> 'name'))), '[]'::jsonb)
        from jsonb_array_elements(public.due_orders()) placed
      ),
      'routes', (
        select coalesce(jsonb_agg(jsonb_build_object('key', concat(route ->> 'id', ':', public.store_day()), 'label', route ->> 'name')), '[]'::jsonb)
        from jsonb_array_elements(today) route
      ),
      'replies', (
        select coalesce(jsonb_agg(jsonb_build_object('key', concat(placed ->> 'order_id', ':', placed ->> 'reply'), 'label', placed ->> 'name')), '[]'::jsonb)
        from jsonb_array_elements(today) route, jsonb_array_elements(route -> 'customers') placed
        where placed ->> 'reply' in ('yes', 'more')
      ),
      'fast', (
        select coalesce(jsonb_agg(jsonb_build_object('key', item ->> 'id', 'label', item ->> 'name')), '[]'::jsonb)
        from jsonb_array_elements(watch -> 'fast') item
      ),
      -- Agotado es otra noticia: quien vio "quedan 2" se entera de que ya no queda.
      'low', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'key', concat(item ->> 'id', case when item ->> 'stock' = '0' then ':0' end), 'label', concat_ws(' · ', item ->> 'name', nullif(item ->> 'option', ''))
        )), '[]'::jsonb)
        from jsonb_array_elements(watch -> 'low') item
      ),
      'hot', (
        select coalesce(jsonb_agg(jsonb_build_object('key', item ->> 'id', 'label', item ->> 'name')), '[]'::jsonb)
        from jsonb_array_elements(public.staff_best_sellers()) item
      )
    );
  end if;
  if sells or packs then
    topics := topics || jsonb_build_object('confirmed', (
      select coalesce(jsonb_agg(jsonb_build_object('key', placed.id, 'label', concat('N.º ', placed.number, ' · ', customer.first_name)) order by placed.confirmed_at), '[]'::jsonb)
      from public.customer_orders placed
      join public.customers customer on customer.id = placed.customer_id
      where placed.status = 'confirmed'
    ));
  end if;
  if packs then
    topics := topics || jsonb_build_object('dispatch', (
      select coalesce(jsonb_agg(jsonb_build_object('key', concat(placed.id, ':', placed.assigned_to), 'label', concat('N.º ', placed.number, ' · ', placed.assigned_name)) order by placed.number), '[]'::jsonb)
      from public.customer_orders placed
      where placed.status = 'packed' and placed.assigned_to is not null and placed.dispatched_at is null
    ));
  end if;
  if (select public.has_staff_role(array['delivery'])) and not is_admin then
    topics := topics || jsonb_build_object('deliveries', (
      select coalesce(jsonb_agg(jsonb_build_object('key', placed.id, 'label', concat('N.º ', placed.number, ' · ', customer.first_name)) order by placed.number), '[]'::jsonb)
      from public.customer_orders placed
      join public.customers customer on customer.id = placed.customer_id
      where placed.status = 'packed' and placed.assigned_to = (select auth.uid())
    ));
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'kind', topic.key, 'items', topic.value, 'seen_at', seen.seen_at,
      'unseen', (select count(*) from jsonb_array_elements(topic.value) item where (item ->> 'key' = any (seen.keys)) is not true)
    )), '[]'::jsonb)
    from jsonb_each(topics) topic
    left join public.staff_news_seen seen on seen.profile_id = (select auth.uid()) and seen.kind = topic.key
  );
end;
$$;
revoke all on function public.staff_news() from public, anon;
grant execute on function public.staff_news() to authenticated;

-- Marca como visto lo que se mostró. Vacío lo deja otra vez sin leer.
create function public.see_staff_news(p_kind text, p_keys text[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin', 'seller', 'packer', 'delivery']);
  insert into public.staff_news_seen (profile_id, kind, keys) values ((select auth.uid()), p_kind, p_keys)
  on conflict (profile_id, kind) do update set keys = excluded.keys, seen_at = now();
end;
$$;
revoke all on function public.see_staff_news(text, text[]) from public, anon;
grant execute on function public.see_staff_news(text, text[]) to authenticated;

commit;
