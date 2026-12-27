-- Opiniones de los clientes: de 1 a 5 estrellas y un comentario, solo de lo que ya compraron y recibieron.
begin;

create table if not exists public.product_reviews (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.inventory_products(id) on delete cascade,
  customer_id uuid not null references public.customers(id) on delete cascade,
  rating smallint not null check (rating between 1 and 5),
  body text check (length(body) between 1 and 600),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  hidden_at timestamptz,
  hidden_by_name text,
  unique (product_id, customer_id)
);
create index if not exists product_reviews_visible_idx on public.product_reviews (product_id, updated_at desc) where hidden_at is null;
alter table public.product_reviews enable row level security;
revoke all on public.product_reviews from anon, authenticated;

-- El promedio de cada producto, para la tienda.
create or replace function public.product_ratings()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_object_agg(product_id, jsonb_build_object('average', average, 'count', reviews)), '{}'::jsonb)
  from (
    select product_id, round(avg(rating), 1) as average, count(*) as reviews
    from public.product_reviews where hidden_at is null group by product_id
  ) rated;
$$;
revoke all on function public.product_ratings() from public;
grant execute on function public.product_ratings() to anon, authenticated;

-- Las opiniones de un producto. Del cliente solo sale el nombre y la inicial del apellido.
create or replace function public.reviews_of(p_product uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', recent.id, 'rating', recent.rating, 'body', recent.body, 'date', recent.updated_at, 'name', recent.name
  ) order by recent.updated_at desc), '[]'::jsonb)
  from (
    select review.id, review.rating, review.body, review.updated_at,
      concat_ws(' ', initcap(split_part(trim(customer.first_name), ' ', 1)), upper(left(trim(customer.last_name), 1)) || '.') as name
    from public.product_reviews review
    join public.customers customer on customer.id = review.customer_id
    where review.product_id = p_product and review.hidden_at is null
    order by review.updated_at desc limit 50
  ) recent;
$$;
revoke all on function public.reviews_of(uuid) from public;
grant execute on function public.reviews_of(uuid) to anon, authenticated;

-- Lo que el cliente ya recibió, con su opinión si la dio.
create or replace function public.my_reviews()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'product_id', bought.product_id, 'name', bought.name, 'rating', review.rating, 'body', review.body
  ) order by review.id is not null, bought.received_at desc), '[]'::jsonb)
  from (
    select customer.id as customer_id, product.id as product_id, product.name, max(coalesce(placed.collected_at, placed.resolved_at, placed.created_at)) as received_at
    from public.customers customer
    join public.customer_orders placed on placed.customer_id = customer.id and placed.status in ('received', 'delivered')
    join public.customer_order_items line on line.order_id = placed.id
    join public.inventory_variants variant on variant.id = line.variant_id
    join public.inventory_products product on product.id = variant.product_id
    where customer.profile_id = (select auth.uid())
    group by customer.id, product.id, product.name
  ) bought
  left join public.product_reviews review on review.product_id = bought.product_id and review.customer_id = bought.customer_id;
$$;
revoke all on function public.my_reviews() from public, anon;
grant execute on function public.my_reviews() to authenticated;

create or replace function public.save_review(p_product uuid, p_rating integer, p_body text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  buyer uuid;
  said text := nullif(trim(p_body), '');
begin
  select customer.id into buyer
  from public.customers customer
  where customer.profile_id = (select auth.uid()) and exists (
    select 1 from public.customer_orders placed
    join public.customer_order_items line on line.order_id = placed.id
    join public.inventory_variants variant on variant.id = line.variant_id
    where placed.customer_id = customer.id and placed.status in ('received', 'delivered') and variant.product_id = p_product
  );
  if buyer is null then
    raise exception 'NOT_PURCHASED' using errcode = '42501';
  end if;
  if p_rating is null or p_rating not between 1 and 5 or length(said) > 600 then
    raise exception 'INVALID_REVIEW' using errcode = '22023';
  end if;
  -- Si la tienda la ocultó, cambiarla no la vuelve a mostrar.
  insert into public.product_reviews (product_id, customer_id, rating, body) values (p_product, buyer, p_rating, said)
  on conflict (product_id, customer_id) do update set rating = excluded.rating, body = excluded.body, updated_at = now();
end;
$$;
revoke all on function public.save_review(uuid, integer, text) from public, anon;
grant execute on function public.save_review(uuid, integer, text) to authenticated;

create or replace function public.staff_reviews()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin', 'seller']);
  return (
    select coalesce(jsonb_agg(to_jsonb(recent) order by recent.updated_at desc), '[]'::jsonb)
    from (
      select review.id, review.rating, review.body, review.updated_at, review.hidden_at, review.hidden_by_name,
        product.name as product, concat_ws(' ', customer.first_name, customer.last_name) as customer, customer.code, customer.phone
      from public.product_reviews review
      join public.inventory_products product on product.id = review.product_id
      join public.customers customer on customer.id = review.customer_id
      order by review.updated_at desc limit 300
    ) recent
  );
end;
$$;
revoke all on function public.staff_reviews() from public, anon;
grant execute on function public.staff_reviews() to authenticated;

create or replace function public.admin_hide_review(p_review uuid, p_hidden boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin']);
  update public.product_reviews
  set hidden_at = case when p_hidden then now() end,
      hidden_by_name = case when p_hidden then (select full_name from public.profiles where id = (select auth.uid())) end
  where id = p_review;
end;
$$;
revoke all on function public.admin_hide_review(uuid, boolean) from public, anon;
grant execute on function public.admin_hide_review(uuid, boolean) to authenticated;

commit;
notify pgrst, 'reload schema';
select 'LISTO: opiniones de los clientes' as resultado;
