-- Winkel: borrar todas las fotos de un producto ya guardado y subir otras, con sus colores, diseños y tallas nuevos.
-- Va después de 20261228280000_edit_variants.sql y 20261229280000_edit_photos.sql. Se puede repetir sin problema.
begin;

-- Todo o nada: si algo falla, el producto se queda con las fotos y opciones que tenía. Devuelve las fotos viejas, para borrar sus archivos.
-- p_variants: la lista completa como debe quedar, igual que en admin_save_variants. Las que llevan id conservan su cantidad y su historial.
create or replace function public.admin_redo_product_photos(p_product uuid, p_variants jsonb, p_photos jsonb, p_was text[], p_description text, p_category text)
returns text[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  before text[];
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
  select coalesce(array_agg(storage_path), '{}') into before from public.inventory_variant_images where product_id = p_product;
  -- Si otra persona las cambió mientras tanto, no se le borra su trabajo.
  if not (before <@ p_was and p_was <@ before) then
    raise exception 'PHOTOS_CHANGED' using errcode = '22023';
  end if;
  delete from public.inventory_variant_images where product_id = p_product;
  perform public.admin_save_variants(p_product, p_variants);

  if exists (select 1 from jsonb_array_elements(p_photos) item where item ->> 'path' is null or item ->> 'color' is null)
    or (select count(distinct item ->> 'path') from jsonb_array_elements(p_photos) item) <> jsonb_array_length(p_photos)
    or exists (select 1 from jsonb_array_elements(p_photos) item group by item ->> 'color' having count(*) > 8)
    or exists (
      select 1 from jsonb_array_elements(p_photos) item
      where item ->> 'path' = any (before)
        or item ->> 'path' not like p_product::text || '/%'
        or not exists (select 1 from storage.objects where bucket_id = 'product-images' and name = item ->> 'path')
        or not exists (select 1 from public.inventory_variants where product_id = p_product and coalesce(nullif(color, ''), design) = item ->> 'color')
    )
  then
    raise exception 'INVALID_PHOTOS' using errcode = '22023';
  end if;
  insert into public.inventory_variant_images (product_id, color, storage_path, sort_order)
  select p_product, item ->> 'color', item ->> 'path', row_number() over (partition by item ->> 'color' order by position) - 1
  from jsonb_array_elements(p_photos) with ordinality as given(item, position);
  update public.inventory_products set description = coalesce(p_description, ''), category = p_category where id = p_product;
  return before;
end;
$$;
revoke all on function public.admin_redo_product_photos(uuid, jsonb, jsonb, text[], text, text) from public, anon;
grant execute on function public.admin_redo_product_photos(uuid, jsonb, jsonb, text[], text, text) to authenticated;

commit;
notify pgrst, 'reload schema';
select 'LISTO: ya se pueden borrar las fotos de un producto y subirlas de nuevo' as resultado;
