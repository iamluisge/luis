-- Agrega los puestos de empleado y delivery, y permite a la administración ver
-- las cuentas y asignarles un puesto.
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check
  check (role in ('customer', 'employee', 'seller', 'delivery', 'admin'));

create or replace function public.admin_list_accounts()
returns table (id uuid, full_name text, email text, role text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  return query
    select p.id, p.full_name, u.email::text, p.role
    from public.profiles p
    join auth.users u on u.id = p.id
    where u.email_confirmed_at is not null
    order by p.role = 'customer', p.full_name;
end;
$$;

create or replace function public.admin_set_staff_role(p_account uuid, p_role text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  if p_role is null or p_role not in ('customer', 'employee', 'seller', 'delivery') then
    raise exception 'INVALID_ROLE' using errcode = '22023';
  end if;
  -- Nunca cambia a una cuenta administradora ni crea otra.
  update public.profiles
  set role = p_role
  where profiles.id = p_account
    and profiles.role <> 'admin'
    and exists (
      select 1 from auth.users u
      where u.id = p_account and u.email_confirmed_at is not null
    );
  if not found then
    raise exception 'ACCOUNT_NOT_ELIGIBLE' using errcode = '22023';
  end if;
end;
$$;

revoke all on function public.admin_list_accounts() from public, anon;
revoke all on function public.admin_set_staff_role(uuid, text) from public, anon;
grant execute on function public.admin_list_accounts() to authenticated;
grant execute on function public.admin_set_staff_role(uuid, text) to authenticated;
