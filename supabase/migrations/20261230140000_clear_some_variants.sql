-- «Sacar todo» en Ajustes de inventario: ahora también se puede sacar solo un color, un diseño o una talla.
-- Y a quien lo tenía apartado le sale agotado en su carrito, hasta que lo elimine.
-- Va después de 20261230130000_clear_product_stock.sql. Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

drop function if exists public.admin_product_holders(uuid);
drop function if exists public.admin_clear_product(uuid, integer, text);
drop function if exists public.admin_pull_product(uuid, uuid);

-- Lo que se sacó de un apartado: el cliente lo sigue viendo en su carrito, agotado y sin cobrarse.
create table if not exists public.sold_out_cart_items (
  customer_id uuid not null references public.customers(id) on delete cascade,
  variant_id uuid not null references public.inventory_variants(id) on delete cascade,
  product_name text not null,
  option_name text not null,
  quantity integer not null check (quantity > 0),
  created_at timestamptz not null default now(),
  primary key (customer_id, variant_id)
);
alter table public.sold_out_cart_items enable row level security;
revoke all on public.sold_out_cart_items from public, anon, authenticated, service_role;

-- Los que todavía cuentan: ni llegó más, ni pasaron los 9 días de un apartado, ni el cliente confirmó otro pedido después.
create or replace function public.sold_out_of(p_customer uuid)
returns setof public.sold_out_cart_items
language sql
stable
security definer
set search_path = ''
as $$
  select gone.* from public.sold_out_cart_items gone
  join public.inventory_variants variant on variant.id = gone.variant_id
  where gone.customer_id = p_customer and variant.stock = 0 and gone.created_at > now() - interval '9 days'
    and not exists (select 1 from public.customer_orders placed where placed.customer_id = p_customer and placed.status <> 'reserved' and placed.confirmed_at > gone.created_at);
$$;
revoke all on function public.sold_out_of(uuid) from public, anon, authenticated;

create or replace function public.my_sold_out()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'variant_id', gone.variant_id, 'product_name', gone.product_name, 'option_name', gone.option_name, 'quantity', gone.quantity,
    'photo', (
      select image.storage_path from public.inventory_variant_images image where image.product_id = variant.product_id
      order by image.color = coalesce(nullif(variant.color, ''), variant.design) desc, image.sort_order limit 1
    )
  ) order by gone.created_at, gone.product_name), '[]'::jsonb)
  from public.customers buyer cross join lateral public.sold_out_of(buyer.id) gone
  join public.inventory_variants variant on variant.id = gone.variant_id
  where buyer.profile_id = (select auth.uid());
$$;

create or replace function public.remove_my_sold_out(p_variant uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.sold_out_cart_items gone using public.customers buyer
  where gone.variant_id = p_variant and buyer.id = gone.customer_id and buyer.profile_id = (select auth.uid());
$$;
revoke all on function public.my_sold_out(), public.remove_my_sold_out(uuid) from public, anon;
grant execute on function public.my_sold_out(), public.remove_my_sold_out(uuid) to authenticated;

-- Mientras el cliente no lo elimine, no puede apartar más ni finalizar. A la tienda no la detiene.
do $$
declare
  change record;
  definition text;
  target oid;
begin
  for change in select * from (values
    ('set_cart_item', '  if p_quantity > previous and can_sell is not true then', 'p_quantity > previous and '),
    ('confirm_order', '  if not buyer.is_active then', '')
  ) as line (name, anchor, condition) loop
    select proc.oid into strict target from pg_proc proc where proc.pronamespace = 'public'::regnamespace and proc.proname = change.name;
    definition := pg_get_functiondef(target);
    if position('SOLD_OUT_IN_CART' in definition) = 0 then
      if position(change.anchor in definition) = 0 then raise exception '% cambió: hay que revisarla', change.name; end if;
      execute replace(definition, change.anchor, '  if p_customer is null and ' || change.condition || 'exists (select 1 from public.sold_out_of(buyer.id)) then
    raise exception ''SOLD_OUT_IN_CART'' using errcode = ''22023'';
  end if;
' || change.anchor);
    end if;
  end loop;
end;
$$;

-- "p_variants" en las tres funciones: solo esas opciones. Vacío: el producto completo.
-- Lo que hay de un producto: existencias, apartados y pedidos que todavía no han salido.
create or replace function public.admin_product_holders(p_product uuid, p_variants uuid[] default null)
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
    'stock', (select coalesce(sum(variant.stock), 0) from public.inventory_variants variant where variant.product_id = p_product and (p_variants is null or variant.id = any (p_variants))),
    'orders', (
      select coalesce(jsonb_agg(to_jsonb(held) order by held.number), '[]'::jsonb) from (
        select placed.id, placed.number, placed.status, placed.paid, placed.dispatched_at is not null as dispatched,
          concat_ws(' ', customer.first_name, customer.last_name) as name, customer.code, customer.phone,
          sum(item.quantity)::integer as units,
          string_agg(item.quantity || ' × ' || coalesce(nullif(concat_ws(' · ', nullif(variant.color, ''), nullif(variant.design, ''), nullif(variant.size, '')), ''), 'Única opción'), ', ' order by variant.color, variant.design, variant.size) as options,
          -- No lleva nada más.
          not exists (
            select 1 from public.customer_order_items other join public.inventory_variants kind on kind.id = other.variant_id
            where other.order_id = placed.id and not (kind.product_id = p_product and (p_variants is null or kind.id = any (p_variants)))
          ) as only_this
        from public.customer_order_items item
        join public.inventory_variants variant on variant.id = item.variant_id and variant.product_id = p_product and (p_variants is null or variant.id = any (p_variants))
        join public.customer_orders placed on placed.id = item.order_id
        join public.customers customer on customer.id = placed.customer_id
        where placed.status in ('reserved', 'payment_review', 'payment_rejected', 'confirmed', 'collecting', 'preparing', 'packed')
        group by placed.id, customer.id
      ) held
    )
  );
end;
$$;

-- "p_seen" es lo que se veía en la pantalla: si llegó mercancía mientras tanto, no se saca sin que se sepa.
create or replace function public.admin_clear_product(p_product uuid, p_seen integer, p_reason text, p_variants uuid[] default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  why text := trim(coalesce(p_reason, ''));
  who text := (select full_name from public.profiles where id = (select auth.uid()));
  there integer;
  cart record;
  held integer;
  cleared integer := 0;
  units integer := 0;
  title text := case when p_variants is null then 'Sacado todo: ' else 'Sacado: ' end;
  kept jsonb := '[]'::jsonb;
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  if length(why) not between 3 and 200 or cardinality(p_variants) = 0 then
    raise exception 'INVALID_ADJUSTMENT' using errcode = '22023';
  end if;
  if not exists (select 1 from public.inventory_products where id = p_product) then
    raise exception 'PRODUCT_NOT_FOUND' using errcode = '22023';
  end if;
  -- El mismo orden de siempre: primero los pedidos y después las existencias.
  perform 1 from public.customer_orders placed
  where placed.status = 'reserved' and exists (
    select 1 from public.customer_order_items item join public.inventory_variants variant on variant.id = item.variant_id
    where item.order_id = placed.id and variant.product_id = p_product and (p_variants is null or variant.id = any (p_variants))
  ) order by placed.id for update;
  perform 1 from public.inventory_variants variant where variant.product_id = p_product and (p_variants is null or variant.id = any (p_variants)) order by id for update;
  select coalesce(sum(variant.stock), 0) into there from public.inventory_variants variant where variant.product_id = p_product and (p_variants is null or variant.id = any (p_variants));
  if p_seen is null or there > p_seen then
    raise exception 'STOCK_CHANGED' using errcode = '22023';
  end if;
  insert into public.inventory_adjustments (product_id, variant_id, option_name, previous, stock, reason, user_id, user_name)
  select p_product, id, coalesce(nullif(concat_ws(' · ', nullif(color, ''), nullif(design, ''), nullif(size, '')), ''), 'Única opción'), stock, 0, title || why, (select auth.uid()), who
  from public.inventory_variants variant where variant.product_id = p_product and (p_variants is null or variant.id = any (p_variants)) and stock > 0;
  update public.inventory_variants variant set stock = 0 where variant.product_id = p_product and (p_variants is null or variant.id = any (p_variants)) and variant.stock > 0;

  -- Lo apartado sale del sistema: no vuelve a las existencias.
  for cart in
    select placed.id, placed.customer_id, placed.number, placed.paid, concat_ws(' ', customer.first_name, customer.last_name) as name
    from public.customer_orders placed join public.customers customer on customer.id = placed.customer_id
    where placed.status = 'reserved' and exists (
      select 1 from public.customer_order_items item join public.inventory_variants variant on variant.id = item.variant_id
      where item.order_id = placed.id and variant.product_id = p_product and (p_variants is null or variant.id = any (p_variants))
    ) order by placed.id
  loop
    begin
      with gone as (
        delete from public.customer_order_items item using public.inventory_variants variant
        where item.order_id = cart.id and variant.id = item.variant_id and variant.product_id = p_product and (p_variants is null or variant.id = any (p_variants))
        returning item.variant_id, item.product_name, item.option_name, item.quantity
      ), noted as (
        insert into public.sold_out_cart_items (customer_id, variant_id, product_name, option_name, quantity)
        select cart.customer_id, gone.variant_id, gone.product_name, gone.option_name, gone.quantity from gone
        on conflict (customer_id, variant_id) do update set quantity = excluded.quantity, created_at = now()
      ) select sum(quantity) into held from gone;
      if exists (select 1 from public.customer_order_items where order_id = cart.id) then
        perform public.price_order(cart.id);
        if exists (select 1 from public.customer_orders where id = cart.id and total < paid) then
          raise exception 'BELOW_DEPOSIT' using errcode = '22023';
        end if;
      elsif cart.paid > 0 then
        raise exception 'BELOW_DEPOSIT' using errcode = '22023';
      else
        delete from public.customer_orders where id = cart.id;
      end if;
      cleared := cleared + 1;
      units := units + held;
    exception when sqlstate '22023' then
      -- Ya abonó más de lo que le quedaría: hay dinero que devolver, y eso lo decide una persona.
      kept := kept || jsonb_build_object('number', cart.number, 'name', cart.name, 'paid', cart.paid);
    end;
  end loop;
  if units > 0 then
    insert into public.inventory_adjustments (product_id, option_name, previous, stock, reason, user_id, user_name)
    values (p_product, 'En apartados', units, 0, title || why, (select auth.uid()), who);
  end if;
  return jsonb_build_object('stock', there, 'carts', cleared, 'cart_units', units, 'kept', kept);
end;
$$;

-- Le retira el producto a un pedido confirmado. Si no lleva nada más, el pedido se anula. Nada vuelve a las existencias.
create or replace function public.admin_pull_product(p_product uuid, p_order uuid, p_variants uuid[] default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  placed public.customer_orders;
  wanted jsonb;
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  select * into placed from public.customer_orders where id = p_order and status in ('confirmed', 'collecting', 'preparing', 'packed') for update;
  if not found then
    raise exception 'WRONG_STATUS' using errcode = '22023';
  end if;
  if exists (select 1 from public.customer_order_payments where order_id = p_order and status = 'submitted') then
    raise exception 'TRANSFER_IN_REVIEW' using errcode = '22023';
  end if;
  select jsonb_agg(jsonb_build_object('variant_id', item.variant_id, 'quantity', 0, 'reason', 'unavailable')) into wanted
  from public.customer_order_items item join public.inventory_variants variant on variant.id = item.variant_id
  where item.order_id = p_order and variant.product_id = p_product and (p_variants is null or variant.id = any (p_variants));
  if wanted is null then
    raise exception 'NO_CHANGES' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.customer_order_items item join public.inventory_variants variant on variant.id = item.variant_id
    where item.order_id = p_order and not (variant.product_id = p_product and (p_variants is null or variant.id = any (p_variants)))
  ) then
    return public.admin_edit_order(p_order, wanted) || jsonb_build_object('voided', false);
  end if;
  -- «Anulado» y no «Cancelado»: la falta es de la tienda y no cuenta contra el código del cliente.
  perform public.staff_resolve_order(p_order, 'voided');
  update public.inventory_variants variant set stock = variant.stock - item.quantity
  from public.customer_order_items item where item.order_id = p_order and item.variant_id = variant.id;
  return jsonb_build_object('voided', true, 'total', 0, 'refund', placed.paid - placed.credit_applied);
end;
$$;
revoke all on function public.admin_product_holders(uuid, uuid[]), public.admin_clear_product(uuid, integer, text, uuid[]), public.admin_pull_product(uuid, uuid, uuid[]) from public, anon;
grant execute on function public.admin_product_holders(uuid, uuid[]), public.admin_clear_product(uuid, integer, text, uuid[]), public.admin_pull_product(uuid, uuid, uuid[]) to authenticated;

commit;
notify pgrst, 'reload schema';
select 'LISTO: sacar el producto completo o solo un color, diseño o talla' as resultado;
