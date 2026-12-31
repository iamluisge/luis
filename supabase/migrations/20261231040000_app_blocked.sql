-- Productos que no pueden salir en la aplicación (Google Play no admite algunos): siguen en la página web y en la tienda.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

alter table public.inventory_products add column if not exists app_blocked boolean not null default false;

-- La aplicación la lee antes de enseñar nada. Lleva el nombre para taparlo también en los pedidos.
create or replace function public.app_blocked_products()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name) order by id), '[]'::jsonb)
  from public.inventory_products where app_blocked;
$$;
revoke all on function public.app_blocked_products() from public;
grant execute on function public.app_blocked_products() to anon, authenticated, service_role;

create or replace function public.admin_set_product_app_blocked(p_product uuid, p_blocked boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  update public.inventory_products set app_blocked = coalesce(p_blocked, false) where id = p_product;
  if not found then
    raise exception 'PRODUCT_NOT_FOUND' using errcode = '22023';
  end if;
end;
$$;
revoke all on function public.admin_set_product_app_blocked(uuid, boolean) from public, anon;
grant execute on function public.admin_set_product_app_blocked(uuid, boolean) to authenticated;

commit;
