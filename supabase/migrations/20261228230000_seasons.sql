-- Artículos de temporada (Navidad, San Valentín, Halloween…): cada producto puede llevar la suya,
-- y administración apaga o enciende una temporada completa en la página web.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

alter table public.inventory_products add column if not exists season text;
alter table public.inventory_products drop constraint if exists inventory_products_season_check;
alter table public.inventory_products add constraint inventory_products_season_check check (season in (
  'navidad', 'reyes', 'san-valentin', 'independencia', 'semana-santa', 'madres', 'padres', 'verano', 'clases', 'halloween', 'black-friday'
));
create index if not exists inventory_products_season_idx on public.inventory_products (season) where season is not null;

-- Las temporadas apagadas: sus productos no salen en la web.
create table if not exists public.hidden_seasons (
  season text primary key,
  hidden_at timestamptz not null default now()
);
alter table public.hidden_seasons enable row level security;
revoke all on public.hidden_seasons from public, anon, authenticated;

create or replace function public.set_product_listing()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    -- Si administración lo vuelve a pedir a mano, los 30 días empiezan de nuevo.
    if new.web_wanted and not old.web_wanted then
      new.sold_out_at := null;
      new.web_hidden_at := null;
    end if;
  end if;
  new.is_listed := new.web_wanted and not new.needs_data and new.retail_price is not null and new.web_hidden_at is null
    and not exists (select 1 from public.hidden_seasons hidden where hidden.season = new.season);
  if new.is_listed and new.published_at is null then
    new.published_at := now();
  end if;
  return new;
end;
$$;
revoke all on function public.set_product_listing() from public, anon, authenticated;

create or replace function public.product_seasons()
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
  return jsonb_build_object(
    'products', (select coalesce(jsonb_object_agg(id, season), '{}'::jsonb) from public.inventory_products where season is not null),
    'hidden', (select coalesce(jsonb_agg(season order by season), '[]'::jsonb) from public.hidden_seasons)
  );
end;
$$;
revoke all on function public.product_seasons() from public, anon;
grant execute on function public.product_seasons() to authenticated;

-- Sin temporada: null. Devuelve si el producto quedó saliendo en la web.
create or replace function public.admin_set_product_season(p_product uuid, p_season text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  listed boolean;
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  update public.inventory_products set season = p_season where id = p_product returning is_listed into listed;
  if not found then
    raise exception 'PRODUCT_NOT_FOUND' using errcode = '22023';
  end if;
  return listed;
end;
$$;
revoke all on function public.admin_set_product_season(uuid, text) from public, anon;
grant execute on function public.admin_set_product_season(uuid, text) to authenticated;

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
  -- El trigger vuelve a calcular quién sale en la web.
  update public.inventory_products set season = season where season = any (p_seasons);
end;
$$;
revoke all on function public.admin_set_seasons_hidden(text[], boolean) from public, anon;
grant execute on function public.admin_set_seasons_hidden(text[], boolean) to authenticated;

commit;
notify pgrst, 'reload schema';
select 'LISTO: productos de temporada' as resultado;
