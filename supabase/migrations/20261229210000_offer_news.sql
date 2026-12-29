-- Winky avisa a cada cliente cuando hay ofertas o liquidaciones nuevas: una sola vez, y otra vez solo si se agregan más.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

-- Cuándo entró en oferta. Cambiarle el precio a una oferta que ya estaba no la hace nueva.
alter table public.inventory_products add column if not exists offer_set_at timestamptz;
update public.inventory_products set offer_set_at = now() where offer_price is not null and offer_set_at is null;

create or replace function public.note_new_offer()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.offer_price is null then
    new.offer_set_at := null;
  elsif tg_op = 'INSERT' then
    new.offer_set_at := now();
  elsif old.offer_price is null or new.offer_kind is distinct from old.offer_kind or coalesce(old.offer_ends_at, 'infinity') <= now() then
    new.offer_set_at := now();
  end if;
  return new;
end;
$$;
drop trigger if exists note_new_offer on public.inventory_products;
create trigger note_new_offer before insert or update of offer_price, offer_kind, offer_starts_at, offer_ends_at on public.inventory_products
  for each row execute function public.note_new_offer();

-- Hasta cuándo se le ha avisado a cada cliente. Va con su cuenta: en otro teléfono tampoco se le repite.
create table if not exists public.offer_news_seen (
  profile_id uuid primary key references public.profiles(id) on delete cascade,
  seen_at timestamptz not null default now()
);
alter table public.offer_news_seen enable row level security;
revoke all on public.offer_news_seen from public, anon, authenticated;

-- Cuántos artículos en oferta no se le han avisado a quien pregunta.
create or replace function public.new_offers()
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::integer from public.inventory_products product
  where exists (select 1 from public.profiles where id = (select auth.uid()) and role = 'customer')
    and product.is_listed and public.current_offer(product.offer_price, product.offer_starts_at, product.offer_ends_at, now()) is not null
    and exists (select 1 from public.inventory_variants variant where variant.product_id = product.id and variant.stock > 0)
    and greatest(product.offer_set_at, product.offer_starts_at, product.published_at)
      > coalesce((select seen_at from public.offer_news_seen where profile_id = (select auth.uid())), '-infinity');
$$;

create or replace function public.offers_seen()
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.offer_news_seen (profile_id) select id from public.profiles where id = (select auth.uid()) and role = 'customer'
  on conflict (profile_id) do update set seen_at = now();
$$;

revoke all on function public.note_new_offer(), public.new_offers(), public.offers_seen() from public, anon, authenticated;
grant execute on function public.new_offers(), public.offers_seen() to authenticated;

commit;
notify pgrst, 'reload schema';
select 'LISTO: aviso de ofertas nuevas' as resultado;
