-- Los empleados se crean solo con nombre completo, puesto, correo y contraseña: sin teléfono.
-- Administración puede corregir después el nombre, el correo y la cédula.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

create or replace function public.admin_create_staff(
  p_name text, p_phone text, p_document text, p_email text, p_password text, p_role text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  account uuid := gen_random_uuid();
  account_email text := lower(trim(p_email));
  account_phone text := public.dominican_phone(p_phone);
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
  if account_phone is null and nullif(trim(p_phone), '') is not null then
    raise exception 'INVALID_PHONE' using errcode = '22023';
  end if;
  if account_email is null or length(account_email) > 254 or account_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' then
    raise exception 'INVALID_EMAIL' using errcode = '22023';
  end if;
  if p_password is null or length(p_password) < 8 or octet_length(p_password) > 72 then
    raise exception 'INVALID_PASSWORD' using errcode = '22023';
  end if;
  if exists (select 1 from auth.users where lower(email) = account_email) then
    raise exception 'EMAIL_TAKEN' using errcode = '22023';
  end if;
  if exists (select 1 from public.profiles where phone_normalized = account_phone) then
    raise exception 'PHONE_TAKEN' using errcode = '22023';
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
    jsonb_build_object('full_name', trim(p_name), 'phone', account_phone), now(), now(),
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

create or replace function public.admin_update_staff(p_account uuid, p_name text, p_email text, p_document text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  account_email text := lower(trim(p_email));
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profiles where id = p_account and role <> 'customer') then
    raise exception 'ACCOUNT_NOT_ELIGIBLE' using errcode = '22023';
  end if;
  if coalesce(length(trim(p_name)), 0) not between 2 and 100 or trim(p_name) !~ '\s' then
    raise exception 'INVALID_NAME' using errcode = '22023';
  end if;
  if account_email is null or length(account_email) > 254 or account_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' then
    raise exception 'INVALID_EMAIL' using errcode = '22023';
  end if;
  if exists (select 1 from auth.users where lower(email) = account_email and id <> p_account) then
    raise exception 'EMAIL_TAKEN' using errcode = '22023';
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

commit;
