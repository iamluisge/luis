-- Los empleados entran con un nombre de usuario que no se repite. Solo el
-- administrador principal entra con correo.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

alter table public.profiles add column if not exists is_owner boolean not null default false;
update public.profiles set is_owner = true where id = '21883c26-de6f-4a48-81c2-5f0096eff93a' and role = 'admin';

-- Supabase identifica las cuentas por correo: el usuario "ana" se guarda como una
-- dirección interna que no recibe nada ("lib/staff.ts" usa la misma). Null si no sirve.
create or replace function public.staff_login(p_username text)
returns text
language sql
immutable
set search_path = ''
as $$
  select lower(trim(p_username)) || '@personal.winkel.com.do'
  where length(trim(p_username)) between 3 and 30 and lower(trim(p_username)) ~ '^[a-z0-9]+([._-][a-z0-9]+)*$';
$$;
revoke all on function public.staff_login(text) from public, anon, authenticated;

drop function if exists public.admin_create_staff(text, text, text, text, text, text);
drop function if exists public.admin_create_staff(text, text, text, text, text);
create function public.admin_create_staff(
  p_name text, p_username text, p_password text, p_role text, p_document text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  account uuid := gen_random_uuid();
  account_email text := public.staff_login(p_username);
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  if p_role is null or p_role not in ('packer', 'seller', 'delivery', 'admin') then
    raise exception 'INVALID_ROLE' using errcode = '22023';
  end if;
  if coalesce(length(trim(p_name)), 0) not between 2 and 100 or trim(p_name) !~ '\s' then
    raise exception 'INVALID_NAME' using errcode = '22023';
  end if;
  if account_email is null then
    raise exception 'INVALID_USERNAME' using errcode = '22023';
  end if;
  if p_password is null or length(p_password) < 8 or octet_length(p_password) > 72 then
    raise exception 'INVALID_PASSWORD' using errcode = '22023';
  end if;
  if exists (select 1 from auth.users where lower(email) = account_email) then
    raise exception 'USERNAME_TAKEN' using errcode = '22023';
  end if;

  -- Con "invited_at" el registro sabe que la cuenta la creó la tienda y no pide teléfono.
  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, invited_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, recovery_token, email_change, email_change_token_new
  ) values (
    '00000000-0000-0000-0000-000000000000', account, 'authenticated', 'authenticated', account_email,
    extensions.crypt(p_password, extensions.gen_salt('bf', 10)), now(), now(),
    '{"provider": "email", "providers": ["email"]}',
    jsonb_build_object('full_name', trim(p_name)), now(), now(),
    '', '', '', ''
  );
  insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (
    account::text, account,
    jsonb_build_object('sub', account::text, 'email', account_email, 'email_verified', true),
    'email', now(), now(), now()
  );
  -- El perfil lo creó el registro de la cuenta.
  update public.profiles set role = p_role, document = nullif(trim(p_document), '') where id = account;
  return account;
end;
$$;
revoke all on function public.admin_create_staff(text, text, text, text, text) from public, anon;
grant execute on function public.admin_create_staff(text, text, text, text, text) to authenticated;

drop function if exists public.admin_update_staff(uuid, text, text, text);
create function public.admin_update_staff(p_account uuid, p_name text, p_login text, p_document text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner boolean;
  account_email text;
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  select is_owner into owner from public.profiles where id = p_account and role <> 'customer';
  if owner is null or (owner and p_account <> (select auth.uid())) then
    raise exception 'ACCOUNT_NOT_ELIGIBLE' using errcode = '22023';
  end if;
  if coalesce(length(trim(p_name)), 0) not between 2 and 100 or trim(p_name) !~ '\s' then
    raise exception 'INVALID_NAME' using errcode = '22023';
  end if;
  -- El administrador principal entra con su correo; los demás, con su usuario.
  account_email := case when owner then lower(trim(p_login)) else public.staff_login(p_login) end;
  if account_email is null and not owner then
    raise exception 'INVALID_USERNAME' using errcode = '22023';
  end if;
  if account_email is null or length(account_email) > 254 or account_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' then
    raise exception 'INVALID_EMAIL' using errcode = '22023';
  end if;
  if exists (select 1 from auth.users where lower(email) = account_email and id <> p_account) then
    raise exception '%', case when owner then 'EMAIL_TAKEN' else 'USERNAME_TAKEN' end using errcode = '22023';
  end if;

  update auth.users
  set email = account_email, updated_at = now(),
      raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) || jsonb_build_object('full_name', trim(p_name), 'email', account_email)
  where id = p_account;
  update auth.identities
  set identity_data = identity_data || jsonb_build_object('email', account_email), updated_at = now()
  where user_id = p_account and provider = 'email';
  update public.profiles
  set full_name = trim(p_name), document = nullif(trim(p_document), '')
  where id = p_account;
end;
$$;
revoke all on function public.admin_update_staff(uuid, text, text, text) from public, anon;
grant execute on function public.admin_update_staff(uuid, text, text, text) to authenticated;

drop function if exists public.admin_list_accounts();
create function public.admin_list_accounts()
returns table (id uuid, full_name text, email text, phone text, document text, role text, is_owner boolean)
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
    select p.id, p.full_name, u.email::text, p.phone_normalized, p.document, p.role, p.is_owner
    from public.profiles p
    join auth.users u on u.id = p.id
    where u.email_confirmed_at is not null
    order by p.role = 'customer', p.is_owner desc, p.full_name;
end;
$$;
revoke all on function public.admin_list_accounts() from public, anon;
grant execute on function public.admin_list_accounts() to authenticated;

-- Al administrador principal no lo toca nadie más: ni su contraseña, ni su puesto, ni sus datos.
create or replace function public.admin_set_staff_password(p_account uuid, p_password text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  if p_password is null or length(p_password) < 8 or octet_length(p_password) > 72 then
    raise exception 'INVALID_PASSWORD' using errcode = '22023';
  end if;
  update auth.users
  set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf', 10)), updated_at = now()
  where id = p_account and id <> (select auth.uid())
    and exists (select 1 from public.profiles where id = p_account and role <> 'customer' and not is_owner);
  if not found then
    raise exception 'ACCOUNT_NOT_ELIGIBLE' using errcode = '22023';
  end if;
  delete from auth.sessions where user_id = p_account;
end;
$$;

create or replace function public.protect_owner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Sin sesión es Supabase mismo o el editor SQL.
  if old.is_owner and (select auth.uid()) is not null and (
    old.id <> (select auth.uid())
    or (tg_op = 'UPDATE' and (new.role <> old.role or not new.is_owner))
  ) then
    raise exception 'OWNER_ONLY' using errcode = '42501';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
revoke all on function public.protect_owner() from public, anon, authenticated;
drop trigger if exists protect_owner on public.profiles;
create trigger protect_owner before update or delete on public.profiles
  for each row execute function public.protect_owner();

commit;
