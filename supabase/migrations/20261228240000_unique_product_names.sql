-- No se permiten dos productos con el mismo nombre, aunque cambien las mayúsculas, los acentos o los espacios.
-- Los repetidos que ya existen se quedan como están: solo se revisa al registrar o al cambiar un nombre.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

create or replace function public.product_name_key(p_name text)
returns text
language sql
immutable
set search_path = ''
as $$
  select trim(regexp_replace(translate(lower(p_name), 'áàäâéèëêíìïîóòöôúùüûñ', 'aaaaeeeeiiiioooouuuun'), '\s+', ' ', 'g'));
$$;
revoke all on function public.product_name_key(text) from public, anon, authenticated;
create index if not exists inventory_products_name_key on public.inventory_products (public.product_name_key(name));

create or replace function public.check_product_name()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  key constant text := public.product_name_key(new.name);
begin
  if tg_op = 'UPDATE' then
    if key = public.product_name_key(old.name) then
      return new;
    end if;
  end if;
  -- Dos personas registrando el mismo a la vez: la segunda espera y ya lo encuentra.
  perform pg_advisory_xact_lock(hashtext('product_name'), hashtext(key));
  if exists (select 1 from public.inventory_products where public.product_name_key(name) = key and id <> new.id) then
    raise exception 'DUPLICATE_NAME' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function public.check_product_name() from public, anon, authenticated;
drop trigger if exists inventory_products_name on public.inventory_products;
create trigger inventory_products_name before insert or update of name on public.inventory_products
  for each row execute function public.check_product_name();

commit;
select 'LISTO: productos sin nombres repetidos' as resultado;
