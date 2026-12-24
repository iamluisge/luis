create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text not null default '',
  phone text,
  phone_normalized text unique,
  role text not null default 'customer'
    check (role in ('customer', 'seller', 'admin')),
  created_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

create or replace function public.create_profile_for_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  normalized_phone text;
begin
  normalized_phone := nullif(
    regexp_replace(
      coalesce(new.raw_user_meta_data ->> 'phone', ''),
      '[^0-9]',
      '',
      'g'
    ),
    ''
  );

  if new.invited_at is null and
    (normalized_phone is null or length(normalized_phone) < 8 or length(normalized_phone) > 15)
  then
    raise exception 'PHONE_REQUIRED_OR_INVALID'
      using errcode = '23514';
  end if;

  insert into public.profiles (id, full_name, phone, phone_normalized, role)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'full_name', ''),
    nullif(new.raw_user_meta_data ->> 'phone', ''),
    normalized_phone,
    'customer'
  );

  return new;
end;
$$;

drop trigger if exists on_auth_user_created_profile on auth.users;
create trigger on_auth_user_created_profile
  after insert on auth.users
  for each row execute function public.create_profile_for_auth_user();

create or replace function public.has_admin_role()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles
    where id = (select auth.uid())
      and role = 'admin'
  );
$$;

revoke all on function public.create_profile_for_auth_user() from public, anon, authenticated;
revoke all on function public.has_admin_role() from public, anon;
grant execute on function public.has_admin_role() to authenticated;

revoke all on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;
grant update (full_name, phone) on public.profiles to authenticated;

drop policy if exists "Users read own profile or admins read all" on public.profiles;
create policy "Users read own profile or admins read all"
  on public.profiles for select to authenticated
  using ((select auth.uid()) = id or (select public.has_admin_role()));

drop policy if exists "Users update own contact details" on public.profiles;
create policy "Users update own contact details"
  on public.profiles for update to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

create or replace function public.normalize_profile_phone()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.phone_normalized := nullif(
    regexp_replace(coalesce(new.phone, ''), '[^0-9]', '', 'g'),
    ''
  );
  if new.phone_normalized is not null and
    (length(new.phone_normalized) < 8 or length(new.phone_normalized) > 15)
  then
    raise exception 'PHONE_REQUIRED_OR_INVALID'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists normalize_profile_phone_before_write on public.profiles;
create trigger normalize_profile_phone_before_write
  before insert or update of phone on public.profiles
  for each row execute function public.normalize_profile_phone();
