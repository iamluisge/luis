-- Los clientes pueden ponerse un nombre de usuario único y entrar con él o con su correo.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

alter table public.profiles add column if not exists username text unique;

create table if not exists public.login_attempts (
  username text primary key,
  failures integer not null default 0,
  since timestamptz not null default now()
);
alter table public.login_attempts enable row level security;
revoke all on public.login_attempts from anon, authenticated;

-- Libre también entre los del personal. Null si no está bien escrito.
create or replace function public.username_available(p_username text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case when public.staff_login(p_username) is not null then
    not exists (select 1 from public.profiles where username = lower(trim(p_username)))
    and not exists (select 1 from auth.users where email = public.staff_login(p_username))
  end;
$$;
revoke all on function public.username_available(text) from public;
grant execute on function public.username_available(text) to anon, authenticated;

create or replace function public.set_my_username(p_username text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  wanted text := lower(trim(p_username));
begin
  if not exists (select 1 from public.profiles where id = (select auth.uid()) and role = 'customer') then
    raise exception 'ACCOUNT_REQUIRED' using errcode = '42501';
  end if;
  if exists (select 1 from public.profiles where id = (select auth.uid()) and username = wanted) then
    return wanted;
  end if;
  if public.username_available(wanted) is null then
    raise exception 'INVALID_USERNAME' using errcode = '22023';
  end if;
  if not public.username_available(wanted) then
    raise exception 'USERNAME_TAKEN' using errcode = '22023';
  end if;
  update public.profiles set username = wanted where id = (select auth.uid());
  return wanted;
exception when unique_violation then
  raise exception 'USERNAME_TAKEN' using errcode = '22023';
end;
$$;
revoke all on function public.set_my_username(text) from public, anon;
grant execute on function public.set_my_username(text) to authenticated;

-- El correo de un cliente solo se entrega a quien también sabe su contraseña.
-- Tras 10 fallos seguidos, ese usuario espera 15 minutos o entra con su correo.
create or replace function public.login_email(p_username text, p_password text)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  wanted text := lower(trim(p_username));
  account record;
  tries public.login_attempts;
begin
  select u.email, u.encrypted_password into account
  from public.profiles p join auth.users u on u.id = p.id where p.username = wanted;
  if account.email is null then
    return null;
  end if;
  insert into public.login_attempts (username) values (wanted) on conflict do nothing;
  select * into tries from public.login_attempts where username = wanted for update;
  if tries.since < now() - interval '15 minutes' then
    update public.login_attempts set failures = 0, since = now() where username = wanted returning * into tries;
  end if;
  if tries.failures >= 10 then
    return 'WAIT';
  end if;
  if account.encrypted_password = extensions.crypt(p_password, account.encrypted_password) then
    delete from public.login_attempts where username = wanted;
    return account.email;
  end if;
  update public.login_attempts set failures = failures + 1 where username = wanted;
  return null;
end;
$$;
revoke all on function public.login_email(text, text) from public;
grant execute on function public.login_email(text, text) to anon, authenticated;

-- Un empleado tampoco puede llevar el usuario de un cliente.
create or replace function public.check_staff_username()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.role <> 'customer' and exists (
    select 1 from auth.users u join public.profiles p on public.staff_login(p.username) = u.email
    where u.id = new.id and p.id <> new.id
  ) then
    raise exception 'USERNAME_TAKEN' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function public.check_staff_username() from public, anon, authenticated;
drop trigger if exists check_staff_username on public.profiles;
create trigger check_staff_username before update on public.profiles
  for each row execute function public.check_staff_username();

-- Al registrarse puede elegirlo de una vez. Si otro lo tomó en ese momento, lo pone después en su cuenta.
create or replace function public.create_profile_for_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  normalized_phone text := public.dominican_phone(new.raw_user_meta_data ->> 'phone');
  wanted text := lower(trim(new.raw_user_meta_data ->> 'username'));
begin
  if new.invited_at is null and normalized_phone is null then
    raise exception 'PHONE_REQUIRED_OR_INVALID' using errcode = '23514';
  end if;

  insert into public.profiles (id, full_name, phone, phone_normalized, role, username)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'full_name', ''),
    normalized_phone,
    normalized_phone,
    'customer',
    case when public.username_available(wanted) then wanted end
  );
  return new;
end;
$$;

commit;
