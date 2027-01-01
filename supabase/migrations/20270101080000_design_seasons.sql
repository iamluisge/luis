-- Temporada por diseño: un producto que sale todo el año puede tener diseños (o colores) de Navidad, San Valentín…
-- Al apagar una temporada, en la web se quitan solo esos diseños y el producto sigue saliendo con los demás.
-- Va después de 20270101070000_cancelled_order_notice.sql. Se puede repetir sin problema.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

alter table public.inventory_variants add column if not exists season text;
alter table public.inventory_variants drop constraint if exists inventory_variants_season_check;
alter table public.inventory_variants add constraint inventory_variants_season_check check (season in (
  'navidad', 'reyes', 'san-valentin', 'independencia', 'semana-santa', 'madres', 'padres', 'verano', 'clases', 'halloween', 'black-friday'
));
-- Su temporada está apagada: no sale en la web. En la tienda se vende igual.
alter table public.inventory_variants add column if not exists web_off boolean not null default false;
create index if not exists inventory_variants_season_idx on public.inventory_variants (season) where season is not null;

create or replace function public.set_variant_season()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  -- Una talla nueva de un diseño de temporada lleva la misma temporada.
  if tg_op = 'INSERT' and new.season is null and new.design || new.color <> '' then
    select other.season into new.season from public.inventory_variants other
    where other.product_id = new.product_id and other.design = new.design and other.color = new.color and other.season is not null limit 1;
  end if;
  new.web_off := new.season is not null and exists (select 1 from public.hidden_seasons hidden where hidden.season = new.season);
  return new;
end;
$$;
revoke all on function public.set_variant_season() from public, anon, authenticated;
drop trigger if exists set_variant_season on public.inventory_variants;
create trigger set_variant_season before insert or update of season on public.inventory_variants
  for each row execute function public.set_variant_season();

-- "p_seasons": [{kind: 'design' o 'color', value, season}]. Sin temporada: season null.
create or replace function public.admin_set_design_seasons(p_product uuid, p_seasons jsonb)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  if not exists (select 1 from public.inventory_products where id = p_product) then
    raise exception 'PRODUCT_NOT_FOUND' using errcode = '22023';
  end if;
  update public.inventory_variants variant set season = wanted.season
  from jsonb_to_recordset(p_seasons) as wanted (kind text, value text, season text)
  where variant.product_id = p_product
    and case wanted.kind when 'design' then variant.design = wanted.value when 'color' then variant.color = wanted.value else false end
    and variant.season is distinct from wanted.season;
end;
$$;
revoke all on function public.admin_set_design_seasons(uuid, jsonb) from public, anon;
grant execute on function public.admin_set_design_seasons(uuid, jsonb) to authenticated;

create or replace function public.admin_set_seasons_hidden(p_seasons text[], p_hidden boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  if p_hidden then
    insert into public.hidden_seasons (season) select distinct unnest(p_seasons) on conflict do nothing;
  else
    delete from public.hidden_seasons where season = any (p_seasons);
  end if;
  -- Los triggers vuelven a calcular qué sale en la web.
  update public.inventory_products set season = season where season = any (p_seasons);
  update public.inventory_variants set season = season where season = any (p_seasons);
end;
$$;
revoke all on function public.admin_set_seasons_hidden(text[], boolean) from public, anon;
grant execute on function public.admin_set_seasons_hidden(text[], boolean) to authenticated;

-- El carrito de la web y los avisos de «ya llegó» tratan un diseño apagado igual que un producto que no sale en la web.
do $$
declare
  change record;
  definition text;
  target oid;
begin
  for change in select * from (values
    ('get_cart', 'and product.id = variant.product_id and not product.is_listed', 'and product.id = variant.product_id and (not product.is_listed or variant.web_off)'),
    ('confirm_order', 'where item.order_id = cart.id and not product.is_listed', 'where item.order_id = cart.id and (not product.is_listed or variant.web_off)'),
    ('set_cart_item', 'product.is_listed or (cart_source', '(product.is_listed and not variant.web_off) or (cart_source'),
    ('request_stock_alert', '(p_customer is not null or product.is_listed)', '(p_customer is not null or (product.is_listed and not variant.web_off))'),
    ('my_stock_alerts', 'and alert.seen_at is null and product.is_listed', 'and alert.seen_at is null and not variant.web_off and product.is_listed')
  ) as line (name, was, now_is) loop
    select proc.oid into strict target from pg_proc proc where proc.pronamespace = 'public'::regnamespace and proc.proname = change.name;
    definition := replace(pg_get_functiondef(target), E'\r\n', E'\n');
    if position(change.now_is in definition) = 0 then
      if position(change.was in definition) = 0 then raise exception '% cambió: hay que revisarla', change.name; end if;
      execute replace(definition, change.was, change.now_is);
    end if;
  end loop;
end;
$$;

commit;
notify pgrst, 'reload schema';
select 'LISTO: temporada por diseño' as resultado;
