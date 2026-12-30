-- Ofertas con dos precios: el del por mayor, que sale del primer precio al por mayor, y, si se quiere, otro para el detalle.
-- Ninguno puede quedar al costo o por menos.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

-- El precio de oferta al por mayor va aparte: los precios al por mayor no son públicos. Las fechas y el tipo son los del producto.
create table if not exists public.product_wholesale_offers (
  product_id uuid primary key references public.inventory_products (id) on delete cascade,
  price numeric(12, 2) not null check (price > 0)
);
alter table public.product_wholesale_offers enable row level security;
revoke all on public.product_wholesale_offers from public, anon, authenticated, service_role;
grant select on public.product_wholesale_offers to authenticated;
drop policy if exists "Admins read wholesale offers" on public.product_wholesale_offers;
create policy "Admins read wholesale offers" on public.product_wholesale_offers for select to authenticated using ((select public.has_admin_role()));

create or replace function public.wholesale_offer(p_product uuid, p_moment timestamptz)
returns numeric language sql stable security definer set search_path = ''
as $$
  select public.current_offer(offered.price, product.offer_starts_at, product.offer_ends_at, p_moment)
  from public.product_wholesale_offers offered join public.inventory_products product on product.id = offered.product_id
  where offered.product_id = p_product;
$$;

create or replace function public.wholesale_offers(p_all boolean)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_object_agg(product.id, jsonb_build_object('price', offered.price, 'kind', product.offer_kind, 'ends_at', product.offer_ends_at)), '{}'::jsonb)
  from public.product_wholesale_offers offered join public.inventory_products product on product.id = offered.product_id
  where (product.is_listed or p_all) and public.current_offer(offered.price, product.offer_starts_at, product.offer_ends_at, now()) is not null;
$$;
revoke all on function public.wholesale_offer(uuid, timestamptz), public.wholesale_offers(boolean) from public, anon, authenticated;

-- Cuándo entró en oferta, con cualquiera de los dos precios.
create or replace function public.note_new_offer()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.offer_price is null and not exists (select 1 from public.product_wholesale_offers where product_id = new.id) then
    new.offer_set_at := null;
  elsif tg_op = 'INSERT' then
    new.offer_set_at := now();
  elsif old.offer_set_at is null or new.offer_kind is distinct from old.offer_kind or coalesce(old.offer_ends_at, 'infinity') <= now() then
    new.offer_set_at := now();
  end if;
  return new;
end;
$$;
revoke all on function public.note_new_offer() from public, anon, authenticated;

-- Donde ya se cobraba la oferta, ahora también cuenta la del por mayor para quien compra al por mayor.
do $$
declare
  change record;
  definition text;
  target oid;
begin
  for change in select * from (values
    ('price_order', 'public.current_offer(product.offer_price, product.offer_starts_at, product.offer_ends_at, moment) as offer_price,',
      'public.current_offer(product.offer_price, product.offer_starts_at, product.offer_ends_at, moment) as offer_price, public.wholesale_offer(product.id, moment) as wholesale_offer,'),
    ('price_order', 'on_offer = priced.offer_price is not null,', 'on_offer = priced.offer_price is not null or (use_wholesale and priced.wholesale_offer is not null),'),
    ('price_order', 'then least(priced.offer_price,', 'then least(priced.wholesale_offer, priced.offer_price,'),
    ('refresh_cart_prices', 'item.unit_price = product.offer_price then', 'item.unit_price in (product.offer_price, (select offered.price from public.product_wholesale_offers offered where offered.product_id = product.id)) then'),
    ('reprice_confirmed_order', 'offered := public.current_offer(product.offer_price, product.offer_starts_at, product.offer_ends_at, now());',
      'offered := least(public.current_offer(product.offer_price, product.offer_starts_at, product.offer_ends_at, now()), case when placed.wholesale then public.wholesale_offer(p_product, now()) end);'),
    ('notice_tick', 'where offer_price is not null', 'where offer_set_at is not null'),
    ('new_offers', 'and public.current_offer(product.offer_price, product.offer_starts_at, product.offer_ends_at, now()) is not null',
      'and (public.current_offer(product.offer_price, product.offer_starts_at, product.offer_ends_at, now()) is not null or (public.wholesale_offer(product.id, now()) is not null and exists (select 1 from public.customers buyer where buyer.profile_id = (select auth.uid()) and buyer.price_type = ''wholesale'')))'),
    ('customer_prices', '''prices'', case when use_wholesale', '''offers'', case when use_wholesale then public.wholesale_offers(is_staff) else ''{}''::jsonb end, ''prices'', case when use_wholesale')
  ) as line (name, old, new) loop
    select proc.oid into strict target from pg_proc proc where proc.pronamespace = 'public'::regnamespace and proc.proname = change.name;
    definition := pg_get_functiondef(target);
    if position(change.new in definition) = 0 then
      if position(change.old in definition) = 0 then raise exception '% cambió: hay que revisarla', change.name; end if;
      execute replace(definition, change.old, change.new);
    end if;
  end loop;
end;
$$;

-- p_wholesale vacío quita la oferta. p_retail vacío: solo al por mayor.
create or replace function public.admin_set_offer(
  p_product uuid, p_wholesale numeric, p_retail numeric default null, p_kind text default 'offer', p_starts timestamptz default null, p_ends timestamptz default null
)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  wholesale numeric := round(p_wholesale, 2);
  retail numeric := case when p_wholesale is not null then round(p_retail, 2) end;
  first_price numeric;
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  if wholesale is null then
    delete from public.product_wholesale_offers where product_id = p_product;
  else
    if exists (select 1 from public.inventory_product_costs where product_id = p_product and cost_price >= least(wholesale, retail)) then
      raise exception 'OFFER_BELOW_COST' using errcode = '22023';
    end if;
    -- La oferta sale del primer precio al por mayor, que es el más alto. Y al detalle nunca es más barata que al por mayor.
    select price into first_price from public.inventory_wholesale_tiers where product_id = p_product order by min_quantity limit 1;
    if first_price is null or wholesale >= first_price or retail < wholesale or p_ends <= now() then
      raise exception 'INVALID_OFFER' using errcode = '22023';
    end if;
    insert into public.product_wholesale_offers (product_id, price) values (p_product, wholesale)
    on conflict (product_id) do update set price = excluded.price;
  end if;
  update public.inventory_products
  set offer_price = retail, offer_kind = case when wholesale is null then 'offer' else p_kind end,
      offer_starts_at = case when wholesale is not null then p_starts end,
      offer_ends_at = case when wholesale is not null then p_ends end
  where id = p_product and (retail is null or retail < retail_price);
  if not found then
    raise exception 'INVALID_OFFER' using errcode = '22023';
  end if;
  -- Cambiar solo el precio al por mayor también cambia los pedidos que lo llevan.
  perform public.reprice_product(p_product);
end;
$$;
revoke all on function public.admin_set_offer(uuid, numeric, numeric, text, timestamptz, timestamptz) from public, anon;
grant execute on function public.admin_set_offer(uuid, numeric, numeric, text, timestamptz, timestamptz) to authenticated;
drop function if exists public.admin_set_product_offer(uuid, numeric, text, timestamptz, timestamptz);

commit;
notify pgrst, 'reload schema';
select 'LISTO: ofertas al por mayor y al detalle' as resultado;
