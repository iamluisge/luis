-- Winkel: eliminar un suplidor.
-- Si tiene productos o compras, sale de las listas pero sus facturas y reportes conservan el nombre.
-- Va después de 20261226440000_winky_web.sql. Se puede repetir sin problema.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

alter table public.suppliers add column if not exists deleted_at timestamptz;
-- El nombre de uno eliminado se puede volver a registrar.
drop index if exists public.suppliers_name_key;
create unique index suppliers_name_key on public.suppliers (public.normalize_place(name)) where deleted_at is null;

create or replace function public.admin_delete_supplier(p_supplier uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  perform 1 from public.suppliers where id = p_supplier and deleted_at is null for update;
  if not found then
    raise exception 'UNKNOWN_SUPPLIER' using errcode = '22023';
  end if;
  if exists (select 1 from public.inventory_product_costs where supplier_id = p_supplier)
    or exists (select 1 from public.purchases where supplier_id = p_supplier)
  then
    update public.suppliers set deleted_at = now(), is_active = false where id = p_supplier;
  else
    delete from public.suppliers where id = p_supplier;
  end if;
end;
$$;
revoke all on function public.admin_delete_supplier(uuid) from public, anon;
grant execute on function public.admin_delete_supplier(uuid) to authenticated;

notify pgrst, 'reload schema';
commit;

select 'LISTO: eliminar suplidores' as resultado;
