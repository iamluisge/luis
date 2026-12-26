-- Precio al por mayor o al detalle según el cliente. La primera compra decide:
-- 6 unidades o más, mayorista; menos, detalle. La administración puede cambiarlo.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run una sola vez.
begin;

-- Vacío: todavía no ha hecho su primera compra.
alter table public.customers
  add column price_type text check (price_type in ('wholesale', 'retail'));
alter table public.customer_orders
  add column units integer check (units > 0);

create function public.admin_set_customer_price_type(p_customer uuid, p_type text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  update public.customers set price_type = p_type where id = p_customer;
  if not found then
    raise exception 'UNKNOWN_CUSTOMER' using errcode = '22023';
  end if;
end;
$$;
revoke all on function public.admin_set_customer_price_type(uuid, text) from public, anon;
grant execute on function public.admin_set_customer_price_type(uuid, text) to authenticated;

-- Cuenta la compra entregada, no el pedido: uno cancelado no decide nada.
create function public.set_price_type_after_first_purchase()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'delivered' and new.units is not null then
    update public.customers
    set price_type = case when new.units >= 6 then 'wholesale' else 'retail' end
    where id = new.customer_id and price_type is null;
  end if;
  return null;
end;
$$;
revoke all on function public.set_price_type_after_first_purchase() from public, anon, authenticated;
create trigger set_price_type_after_order
  after insert or update of status on public.customer_orders
  for each row execute function public.set_price_type_after_first_purchase();

-- Una sola regla para la web y el sistema interno. Los precios al por mayor solo
-- se entregan cuando al cliente le tocan. El personal indica el cliente; en la web
-- es siempre el de la cuenta que inició sesión.
create function public.customer_prices(p_units integer, p_customer uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  is_staff boolean := (select public.has_staff_role(array['admin', 'employee', 'seller']));
  buyer public.customers;
  use_wholesale boolean;
begin
  if p_customer is not null and not is_staff then
    raise exception 'STAFF_REQUIRED' using errcode = '42501';
  end if;
  select * into buyer from public.customers
  where is_active and case
    when p_customer is not null then id = p_customer
    else profile_id = (select auth.uid())
  end;
  if buyer.id is null then
    return jsonb_build_object('code', null, 'price_type', null, 'wholesale', false, 'prices', '{}'::jsonb);
  end if;
  use_wholesale := coalesce(buyer.price_type = 'wholesale', coalesce(p_units, 0) >= 6);
  return jsonb_build_object(
    'code', buyer.code,
    'price_type', buyer.price_type,
    'wholesale', use_wholesale,
    -- Por producto: precios 1 a 4 (1 a 2, 3 a 5, 6 a 11, 12 o más unidades).
    'prices', case when use_wholesale then coalesce((
      select jsonb_object_agg(priced.product_id, priced.prices)
      from (
        select tier.product_id, jsonb_agg(tier.price order by tier.min_quantity) as prices
        from public.inventory_wholesale_tiers tier
        join public.inventory_products product on product.id = tier.product_id
        where product.is_listed or is_staff
        group by tier.product_id
        having count(*) = 4
      ) priced
    ), '{}'::jsonb) else '{}'::jsonb end
  );
end;
$$;
revoke all on function public.customer_prices(integer, uuid) from public, anon;
grant execute on function public.customer_prices(integer, uuid) to authenticated;

commit;
