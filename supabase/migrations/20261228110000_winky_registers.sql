-- Winky registra a los clientes por WhatsApp y contesta sobre su cuenta, sus pedidos y los precios.
-- Va después de 20261228100000_whatsapp_queue_and_credit.sql. Se puede repetir sin problema.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

-- Registra a quien escribe desde ese teléfono, o le completa lo que le falte. Lo que ya tenía no se cambia.
-- El código y la ruta salen solos, con las mismas reglas que cuando lo registra una vendedora.
create or replace function public.assistant_register(
  p_phone text, p_first_name text, p_last_name text,
  p_province text, p_municipality text, p_sector text, p_address text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  buyer public.customers;
begin
  if public.dominican_phone(p_phone) is distinct from p_phone then
    raise exception 'INVALID_PHONE' using errcode = '22023';
  end if;
  insert into public.customers (first_name, last_name, phone, province, municipality, sector, address)
  values (p_first_name, p_last_name, p_phone, p_province, p_municipality, p_sector, p_address)
  on conflict (phone) do nothing
  returning * into buyer;
  if buyer.id is null then
    select * into buyer from public.customers where phone = p_phone for update;
    if not buyer.is_active then
      raise exception 'CUSTOMER_CODE_CANCELLED' using errcode = '22023';
    end if;
    if buyer.needs_data then
      -- El municipio va con su provincia: si falta uno de los dos, se ponen juntos.
      update public.customers set
        last_name = coalesce(last_name, p_last_name),
        province = case when province is null or municipality is null then p_province else province end,
        municipality = case when province is null or municipality is null then p_municipality else municipality end,
        sector = coalesce(sector, p_sector), address = coalesce(address, p_address)
      where id = buyer.id returning * into buyer;
    end if;
  end if;
  return jsonb_build_object('code', buyer.code, 'name', buyer.first_name);
end;
$$;

-- Lo que se le puede decir de su cuenta a quien escribe desde ese teléfono, y los precios de cada artículo.
create or replace function public.assistant_account(p_phone text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'customer', (
      select jsonb_build_object(
        'code', buyer.code, 'name', concat_ws(' ', buyer.first_name, buyer.last_name), 'price_type', buyer.price_type,
        'province', buyer.province, 'municipality', buyer.municipality, 'sector', buyer.sector, 'address', buyer.address,
        'active', buyer.is_active, 'needs_data', buyer.needs_data,
        'points', greatest(public.points_balance(buyer.id), 0),
        'orders', (
          select coalesce(jsonb_agg(to_jsonb(recent) order by recent.created_at desc), '[]'::jsonb) from (
            select placed.number, placed.status, placed.units, placed.total, placed.paid, placed.delivery_date, placed.created_at
            from public.customer_orders placed where placed.customer_id = buyer.id and placed.number is not null
            order by placed.created_at desc limit 5
          ) recent
        )
      ) from public.customers buyer where buyer.phone = p_phone
    ),
    'prices', (
      select coalesce(jsonb_object_agg(product.id, jsonb_build_object('retail', product.retail_price, 'wholesale', (
        select jsonb_agg(tier.price order by tier.min_quantity) from public.inventory_wholesale_tiers tier where tier.product_id = product.id
      ))), '{}'::jsonb)
      from public.inventory_products product where not product.needs_data and product.retail_price is not null
    )
  );
$$;

revoke all on function public.assistant_register(text, text, text, text, text, text, text), public.assistant_account(text) from public, anon, authenticated;
grant execute on function public.assistant_register(text, text, text, text, text, text, text), public.assistant_account(text) to service_role;

-- Winky le dice al cliente cuando lo que eligió es de lo más vendido.
grant execute on function public.best_sellers() to service_role;

notify pgrst, 'reload schema';
commit;
select 'LISTO: Winky ya puede registrar clientes por WhatsApp' as resultado;
