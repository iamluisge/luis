-- Pantalla «Ajustes de inventario»: corregir la cantidad de un artículo con su motivo, y ver los ajustes hechos.
-- Va después de 20261228280000_edit_variants.sql. Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

alter table public.inventory_adjustments add column if not exists reason text;

-- "was" es la cantidad que se veía en la pantalla: si cambió mientras tanto, no se pisa lo vendido o recibido.
create or replace function public.admin_adjust_stock(p_variant uuid, p_was integer, p_stock integer, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  item public.inventory_variants;
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  if p_stock is null or p_stock not between 0 and 100000 or length(trim(coalesce(p_reason, ''))) not between 3 and 200 then
    raise exception 'INVALID_ADJUSTMENT' using errcode = '22023';
  end if;
  select * into item from public.inventory_variants where id = p_variant for update;
  if not found then
    raise exception 'PRODUCT_NOT_FOUND' using errcode = '22023';
  end if;
  if item.stock is distinct from p_was then
    raise exception 'STOCK_CHANGED' using errcode = '22023';
  end if;
  if item.stock = p_stock then return; end if;
  update public.inventory_variants set stock = p_stock where id = p_variant;
  insert into public.inventory_adjustments (product_id, variant_id, option_name, previous, stock, reason, user_id, user_name)
  values (item.product_id, item.id, coalesce(nullif(concat_ws(' · ', nullif(item.color, ''), nullif(item.design, ''), nullif(item.size, '')), ''), 'Única opción'),
    item.stock, p_stock, trim(p_reason), (select auth.uid()), (select full_name from public.profiles where id = (select auth.uid())));
end;
$$;

-- Los últimos 100, también los hechos desde Productos.
create or replace function public.admin_stock_adjustments()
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
  return (select coalesce(jsonb_agg(to_jsonb(recent) order by recent.id desc), '[]'::jsonb) from (
    select past.id, coalesce(product.name, 'Producto eliminado') as name, past.option_name, past.previous, past.stock, past.reason, past.user_name, past.created_at
    from public.inventory_adjustments past left join public.inventory_products product on product.id = past.product_id
    order by past.id desc limit 100
  ) recent);
end;
$$;
revoke all on function public.admin_adjust_stock(uuid, integer, integer, text), public.admin_stock_adjustments() from public, anon;
grant execute on function public.admin_adjust_stock(uuid, integer, integer, text), public.admin_stock_adjustments() to authenticated;

commit;
notify pgrst, 'reload schema';
select 'LISTO: Ajustes de inventario' as resultado;
