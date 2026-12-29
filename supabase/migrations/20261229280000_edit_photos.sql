-- Winkel: cambiar, quitar, agregar u ordenar las fotos de un producto ya registrado.
-- Va después de 20261229270000_repeated_photos.sql. Se puede repetir sin problema.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

-- Llegan todas las fotos como deben quedar, en su orden: [{path, color}]. "p_was" son las que había al abrir.
-- Devuelve las que ya no van, para borrar sus archivos.
create or replace function public.admin_save_product_photos(p_product uuid, p_photos jsonb, p_was text[])
returns text[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  before text[];
  wanted text[];
  removed text[];
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  perform 1 from public.inventory_products where id = p_product and not needs_data for update;
  if not found then
    raise exception 'PRODUCT_NOT_FOUND' using errcode = '22023';
  end if;
  if coalesce(jsonb_typeof(p_photos), '') <> 'array' or jsonb_array_length(p_photos) not between 1 and 50 then
    raise exception 'INVALID_PHOTOS' using errcode = '22023';
  end if;
  select coalesce(array_agg(storage_path order by storage_path), '{}') into before from public.inventory_variant_images where product_id = p_product;
  select array_agg(item ->> 'path' order by item ->> 'path') into wanted from jsonb_array_elements(p_photos) item;
  -- Si otra persona las cambió mientras tanto, no se le borra su trabajo.
  if not (before <@ p_was and p_was <@ before) and not (before <@ wanted and wanted <@ before) then
    raise exception 'PHOTOS_CHANGED' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_array_elements(p_photos) item where item ->> 'path' is null or item ->> 'color' is null)
    or (select count(distinct path) from unnest(wanted) path) <> cardinality(wanted)
    or exists (select 1 from jsonb_array_elements(p_photos) item group by item ->> 'color' having count(*) > 8)
    -- Cada foto va en un color o diseño del producto, o en el grupo que ya tenía.
    or exists (
      select 1 from jsonb_array_elements(p_photos) item
      where not exists (select 1 from public.inventory_variants where product_id = p_product and coalesce(nullif(color, ''), design) = item ->> 'color')
        and not exists (select 1 from public.inventory_variant_images where product_id = p_product and color = item ->> 'color')
    )
    -- Las nuevas tienen que estar subidas, y en la carpeta de este producto.
    or exists (
      select 1 from unnest(wanted) path
      where path <> all (before) and (path not like p_product::text || '/%' or not exists (select 1 from storage.objects where bucket_id = 'product-images' and name = path))
    )
  then
    raise exception 'INVALID_PHOTOS' using errcode = '22023';
  end if;

  select coalesce(array_agg(path), '{}') into removed from unnest(before) path where path <> all (wanted);
  delete from public.inventory_variant_images where product_id = p_product and storage_path = any (removed);
  -- Primero un orden de paso, para poder intercambiar dos.
  update public.inventory_variant_images image set sort_order = 1000 + spot.position
  from (select id, row_number() over (order by id) as position from public.inventory_variant_images where product_id = p_product) spot
  where spot.id = image.id;
  update public.inventory_variant_images image set color = spot.color, sort_order = spot.place
  from (
    select item ->> 'path' as path, item ->> 'color' as color, row_number() over (partition by item ->> 'color' order by position) - 1 as place
    from jsonb_array_elements(p_photos) with ordinality as given(item, position)
  ) spot
  where image.product_id = p_product and image.storage_path = spot.path;
  insert into public.inventory_variant_images (product_id, color, storage_path, sort_order)
  select p_product, spot.color, spot.path, spot.place
  from (
    select item ->> 'path' as path, item ->> 'color' as color, row_number() over (partition by item ->> 'color' order by position) - 1 as place
    from jsonb_array_elements(p_photos) with ordinality as given(item, position)
  ) spot
  where spot.path <> all (before);
  return removed;
end;
$$;
revoke all on function public.admin_save_product_photos(uuid, jsonb, text[]) from public, anon;
grant execute on function public.admin_save_product_photos(uuid, jsonb, text[]) to authenticated;

commit;
notify pgrst, 'reload schema';
select 'LISTO: ya se pueden cambiar las fotos de los productos' as resultado;
