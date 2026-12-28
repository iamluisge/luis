-- Winkel: agregar, quitar o corregir las tallas, colores, diseños y cantidades de un producto ya registrado.
-- Va después de 20261228170000_edit_product.sql. Se puede repetir sin problema.
begin;

-- Cada cantidad corregida a mano: quién, cuándo, cuánto había y cuánto quedó.
create table if not exists public.inventory_adjustments (
  id bigint generated always as identity primary key,
  product_id uuid references public.inventory_products(id) on delete set null,
  variant_id uuid references public.inventory_variants(id) on delete set null,
  option_name text not null,
  previous integer not null,
  stock integer not null,
  user_id uuid references public.profiles(id) on delete set null,
  user_name text,
  created_at timestamptz not null default now()
);
create index if not exists inventory_adjustments_product_idx on public.inventory_adjustments (product_id, created_at desc);
alter table public.inventory_adjustments enable row level security;
revoke all on public.inventory_adjustments from anon, authenticated;

-- Llega la lista completa como debe quedar: [{id?, color, design, size, stock, was?}]. "was" es la cantidad que se veía al abrir.
create or replace function public.admin_save_variants(p_product uuid, p_variants jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  line record;
  target uuid;
  who text;
  label text;
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  perform 1 from public.inventory_products where id = p_product and not needs_data for update;
  if not found then
    raise exception 'PRODUCT_NOT_FOUND' using errcode = '22023';
  end if;
  if coalesce(jsonb_typeof(p_variants), '') <> 'array' or jsonb_array_length(p_variants) not between 1 and 300 then
    raise exception 'INVALID_VARIANTS' using errcode = '22023';
  end if;
  perform 1 from public.inventory_variants where product_id = p_product order by id for update;

  create temporary table wanted_variants on commit drop as
  select position, (item ->> 'id')::uuid as id, trim(coalesce(item ->> 'color', '')) as color, trim(coalesce(item ->> 'design', '')) as design,
    trim(coalesce(item ->> 'size', '')) as size, (item ->> 'stock')::integer as stock, (item ->> 'was')::integer as was
  from jsonb_array_elements(p_variants) with ordinality as given(item, position);

  if exists (select 1 from pg_temp.wanted_variants where length(color) > 60 or length(design) > 60 or length(size) > 60 or stock is null or stock not between 0 and 100000)
    or exists (select 1 from pg_temp.wanted_variants group by lower(color), lower(design), lower(size) having count(*) > 1)
    or exists (select 1 from pg_temp.wanted_variants where id is not null group by id having count(*) > 1)
  then
    raise exception 'INVALID_VARIANTS' using errcode = '22023';
  end if;
  -- Si se vendió o llegó algo mientras se editaba, la cantidad escrita ya no es la buena.
  if exists (
    select 1 from pg_temp.wanted_variants wanted left join public.inventory_variants variant on variant.id = wanted.id and variant.product_id = p_product
    where wanted.id is not null and variant.stock is distinct from wanted.was
  ) then
    raise exception 'STOCK_CHANGED' using errcode = '22023';
  end if;
  -- Lo que ya se compró o se vendió hace falta para las facturas y los reportes.
  if exists (
    select 1 from public.inventory_variants variant
    where variant.product_id = p_product and not exists (select 1 from pg_temp.wanted_variants wanted where wanted.id = variant.id) and (
      exists (select 1 from public.purchase_items where variant_id = variant.id)
      or exists (select 1 from public.customer_order_items where variant_id = variant.id)
      or exists (select 1 from public.order_changes where variant_id = variant.id)
      or exists (select 1 from public.order_return_items where variant_id = variant.id)
      or exists (select 1 from public.order_item_costs where variant_id = variant.id)
    )
  ) then
    raise exception 'VARIANT_HAS_HISTORY' using errcode = '22023';
  end if;
  select full_name into who from public.profiles where id = (select auth.uid());

  -- Las fotos van con el nombre del color o del diseño: si solo cambió de nombre, lo siguen.
  update public.inventory_variant_images image set color = moved.next
  from (
    select changed.old, min(changed.next) as next from (
      select variant.color as old, wanted.color as next from public.inventory_variants variant join pg_temp.wanted_variants wanted on wanted.id = variant.id where variant.color <> ''
      union all
      select variant.design, wanted.design from public.inventory_variants variant join pg_temp.wanted_variants wanted on wanted.id = variant.id where variant.design <> ''
    ) changed
    group by changed.old having count(distinct changed.next) = 1
  ) moved
  where image.product_id = p_product and image.color = moved.old and moved.next <> '' and moved.next <> moved.old
    and not exists (select 1 from pg_temp.wanted_variants where color = moved.old or design = moved.old)
    and not exists (select 1 from public.inventory_variant_images other where other.product_id = p_product and other.color = moved.next);

  insert into public.inventory_adjustments (product_id, option_name, previous, stock, user_id, user_name)
  select p_product, coalesce(nullif(concat_ws(' · ', nullif(variant.color, ''), nullif(variant.design, ''), nullif(variant.size, '')), ''), 'Única opción'), variant.stock, 0, (select auth.uid()), who
  from public.inventory_variants variant
  where variant.product_id = p_product and variant.stock > 0 and not exists (select 1 from pg_temp.wanted_variants wanted where wanted.id = variant.id);
  delete from public.inventory_variants variant
  where variant.product_id = p_product and not exists (select 1 from pg_temp.wanted_variants wanted where wanted.id = variant.id);

  -- Primero un nombre de paso, para poder intercambiar dos.
  update public.inventory_variants variant set color = chr(1) || variant.id
  from pg_temp.wanted_variants wanted
  where wanted.id = variant.id and (variant.color, variant.design, variant.size) is distinct from (wanted.color, wanted.design, wanted.size);
  update public.inventory_variants variant set color = wanted.color, design = wanted.design, size = wanted.size
  from pg_temp.wanted_variants wanted
  where wanted.id = variant.id and variant.color like chr(1) || '%';

  for line in select * from pg_temp.wanted_variants order by position loop
    target := line.id;
    if target is null then
      -- Entra en cero y después sube: así avisa a quien lo esperaba y el producto deja de estar agotado.
      insert into public.inventory_variants (product_id, color, design, size, stock) values (p_product, line.color, line.design, line.size, 0) returning id into target;
    end if;
    if line.stock <> coalesce(line.was, 0) or (line.id is null and line.stock > 0) then
      label := coalesce(nullif(concat_ws(' · ', nullif(line.color, ''), nullif(line.design, ''), nullif(line.size, '')), ''), 'Única opción');
      update public.inventory_variants set stock = line.stock where id = target;
      insert into public.inventory_adjustments (product_id, variant_id, option_name, previous, stock, user_id, user_name)
      values (p_product, target, label, case when line.id is null then 0 else line.was end, line.stock, (select auth.uid()), who);
    end if;
  end loop;
  drop table pg_temp.wanted_variants;
end;
$$;
revoke all on function public.admin_save_variants(uuid, jsonb) from public, anon;
grant execute on function public.admin_save_variants(uuid, jsonb) to authenticated;

commit;
notify pgrst, 'reload schema';
select 'LISTO: ya se pueden agregar y corregir tallas, colores y cantidades' as resultado;
