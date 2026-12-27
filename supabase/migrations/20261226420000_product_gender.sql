-- Género del artículo, para los menús Mujer y Hombre de la tienda.
-- null: todavía nadie lo ha marcado. 'none': no tiene género.
begin;

alter table public.inventory_products add column if not exists gender text
  check (gender in ('women', 'men', 'unisex', 'none'));

update public.inventory_products set gender = case category
    when 'Ropa de mujer' then 'women' when 'Ropa de hombre' then 'men' else 'unisex' end
where gender is null and category in ('Ropa de mujer', 'Ropa de hombre', 'Ropa unisex');

-- Los clientes solo reciben los de productos publicados.
create or replace function public.product_genders()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_object_agg(id, gender), '{}'::jsonb)
  from public.inventory_products
  where gender is not null
    and (is_listed or (select public.has_staff_role(array['admin', 'seller'])));
$$;
revoke all on function public.product_genders() from public;
grant execute on function public.product_genders() to anon, authenticated;

create or replace function public.admin_set_product_gender(p_product uuid, p_gender text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  if p_gender is null or p_gender not in ('women', 'men', 'unisex', 'none') then
    raise exception 'INVALID_GENDER' using errcode = '22023';
  end if;
  update public.inventory_products set gender = p_gender where id = p_product;
  if not found then
    raise exception 'PRODUCT_NOT_FOUND' using errcode = '22023';
  end if;
end;
$$;
revoke all on function public.admin_set_product_gender(uuid, text) from public, anon;
grant execute on function public.admin_set_product_gender(uuid, text) to authenticated;

commit;
notify pgrst, 'reload schema';
select 'LISTO: productos por género' as resultado;
