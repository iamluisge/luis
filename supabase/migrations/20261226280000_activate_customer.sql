-- Las cuentas creadas antes de que el registro pidiera la dirección no tienen
-- código de cliente. Al completar sus datos en la web, el código queda activo.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

create or replace function public.activate_my_customer(
  p_first_name text, p_last_name text, p_phone text,
  p_province text, p_municipality text, p_sector text, p_address text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  account uuid := (select auth.uid());
  customer_phone text := public.dominican_phone(p_phone);
  account_role text;
  customer_code text;
begin
  -- La fila del perfil queda ocupada: dos envíos seguidos no crean dos clientes.
  select role into account_role from public.profiles where id = account for update;
  if account_role is null or not exists (
    select 1 from auth.users where id = account and email_confirmed_at is not null
  ) then
    raise exception 'ACCOUNT_REQUIRED' using errcode = '42501';
  end if;
  if account_role <> 'customer' then
    raise exception 'STAFF_ACCOUNT' using errcode = '42501';
  end if;
  select code into customer_code from public.customers where profile_id = account;
  if customer_code is not null then
    return customer_code;
  end if;
  if customer_phone is null then
    raise exception 'INVALID_PHONE' using errcode = '22023';
  end if;
  if exists (select 1 from public.profiles where phone_normalized = customer_phone and id <> account)
    or exists (select 1 from public.customers where phone = customer_phone and profile_id is not null) then
    raise exception 'PHONE_TAKEN' using errcode = '22023';
  end if;

  update public.profiles
  set phone = customer_phone, full_name = concat_ws(' ', trim(p_first_name), trim(p_last_name))
  where id = account;

  -- Igual que al registrarse: quien ya estaba en el listado conserva su código.
  update public.customers c
  set profile_id = account,
      last_name = coalesce(c.last_name, p_last_name),
      province = case when c.needs_data then p_province else c.province end,
      municipality = case when c.needs_data then p_municipality else c.municipality end,
      sector = case when c.needs_data then p_sector else c.sector end,
      address = case when c.needs_data then p_address else c.address end
  where c.phone = customer_phone and c.profile_id is null
  returning c.code into customer_code;
  if customer_code is null then
    insert into public.customers (first_name, last_name, phone, province, municipality, sector, address, profile_id, created_by)
    values (p_first_name, p_last_name, customer_phone, p_province, p_municipality, p_sector, p_address, account, account)
    returning code into customer_code;
  end if;
  return customer_code;
end;
$$;
revoke all on function public.activate_my_customer(text, text, text, text, text, text, text) from public, anon;
grant execute on function public.activate_my_customer(text, text, text, text, text, text, text) to authenticated;

commit;
