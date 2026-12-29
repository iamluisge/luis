-- Quien crea su cuenta en la web confirma dos cosas: su correo y su WhatsApp. Escribe a la tienda desde su teléfono con un
-- código, y al llegar queda confirmado. Hasta entonces la cuenta no se une a ningún cliente ni recibe su código.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

alter table public.profiles add column if not exists phone_verified_at timestamptz;
-- Las cuentas de antes que ya tienen su código de cliente se quedan como están.
update public.profiles set phone_verified_at = now()
where phone_verified_at is null and exists (select 1 from public.customers where customers.profile_id = profiles.id);

create table if not exists public.phone_checks (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  phone text not null,
  code text not null check (code ~ '^[0-9]{6}$'),
  created_at timestamptz not null default now(),
  looked_at timestamptz,
  passed_at timestamptz
);
create index if not exists phone_checks_person on public.phone_checks (profile_id, created_at desc);
alter table public.phone_checks enable row level security;
revoke all on public.phone_checks from public, anon, authenticated;

-- Con otro número hay que confirmar otra vez.
create or replace function public.forget_phone_check()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if public.dominican_phone(new.phone) is distinct from public.dominican_phone(old.phone) then
    new.phone_verified_at := null;
  end if;
  return new;
end;
$$;
drop trigger if exists forget_phone_check on public.profiles;
create trigger forget_phone_check before update of phone on public.profiles for each row execute function public.forget_phone_check();

-- Un teléfono que alguien puso y nunca confirmó no se lo quita a su dueño.
create or replace function public.free_phone(p_phone text, p_account uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.profiles set phone = null
  where phone_normalized = p_phone and id is distinct from p_account and role = 'customer' and phone_verified_at is null
    and not exists (select 1 from public.customers where customers.profile_id = profiles.id);
$$;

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
  if normalized_phone is not null then
    perform public.free_phone(normalized_phone, new.id);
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

-- Con el correo y el WhatsApp confirmados, la cuenta recibe su código o se une al cliente que ya existía.
create or replace function public.open_customer(p_account uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  data jsonb;
  confirmed_phone text;
  known uuid;
begin
  select account.raw_user_meta_data, person.phone_normalized into data, confirmed_phone
  from auth.users account join public.profiles person on person.id = account.id
  where account.id = p_account and account.email_confirmed_at is not null and person.phone_verified_at is not null and person.role = 'customer'
  for update of person;
  if confirmed_phone is null or exists (select 1 from public.customers where profile_id = p_account) then
    return;
  end if;
  select id into known from public.customers where phone = confirmed_phone and profile_id is null for update;
  if known is not null then
    perform public.fill_customer(known, p_account, data ->> 'last_name', data ->> 'province', data ->> 'municipality', data ->> 'sector', data ->> 'address');
  elsif data ->> 'province' is not null and data ->> 'sector' is not null and data ->> 'address' is not null then
    insert into public.customers (first_name, last_name, phone, province, municipality, sector, address, profile_id, created_by)
    values (
      data ->> 'first_name', data ->> 'last_name', confirmed_phone,
      data ->> 'province', coalesce(data ->> 'municipality', data ->> 'sector'),
      data ->> 'sector', data ->> 'address', p_account, p_account
    );
  end if;
exception when others then
  -- Un dato incorrecto no debe impedir que la persona confirme su cuenta: lo completa después.
  raise warning 'No se pudo crear el cliente de la cuenta %: %', p_account, sqlerrm;
end;
$$;

create or replace function public.create_customer_for_verified_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.email_confirmed_at is not null then
    perform public.open_customer(new.id);
  end if;
  return new;
end;
$$;

-- Da el código para confirmar el teléfono de la cuenta. "p_phone" solo lo manda quien ya entró, si quiere poner otro.
create or replace function public.start_phone_check(p_account uuid, p_phone text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  person public.profiles;
  wanted text := public.dominican_phone(p_phone);
  opened public.phone_checks;
begin
  select * into person from public.profiles where id = p_account and role = 'customer' for update;
  if person.id is null then
    raise exception 'ACCOUNT_REQUIRED' using errcode = '42501';
  end if;
  if p_phone is not null and wanted is null then
    raise exception 'INVALID_PHONE' using errcode = '22023';
  end if;
  if wanted is not null and wanted is distinct from person.phone_normalized then
    -- Quien ya tiene su código de cliente no cambia el teléfono por aquí.
    if exists (select 1 from public.customers where profile_id = p_account) then
      raise exception 'PHONE_TAKEN' using errcode = '22023';
    end if;
    perform public.free_phone(wanted, p_account);
    if exists (select 1 from public.profiles where phone_normalized = wanted and id <> p_account) or exists (select 1 from public.customers where phone = wanted and profile_id is not null) then
      raise exception 'PHONE_TAKEN' using errcode = '22023';
    end if;
    update public.profiles set phone = wanted where id = p_account returning * into person;
  end if;
  if person.phone_verified_at is not null then
    return jsonb_build_object('passed', true, 'phone', person.phone_normalized);
  end if;
  if person.phone_normalized is null then
    return jsonb_build_object('phone', null);
  end if;
  -- Si sale de la página y vuelve, el código sigue siendo el mismo.
  select * into opened from public.phone_checks
  where profile_id = p_account and phone = person.phone_normalized and passed_at is null and created_at > now() - interval '20 minutes' order by created_at desc limit 1;
  if opened.id is null then
    if (select count(*) from public.phone_checks where profile_id = p_account and created_at > now() - interval '1 day') >= 15 then
      raise exception 'TOO_MANY' using errcode = '22023';
    end if;
    insert into public.phone_checks (profile_id, phone, code)
    values (p_account, person.phone_normalized, lpad((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint % 1000000)::text, 6, '0')) returning * into opened;
  end if;
  return jsonb_build_object('id', opened.id, 'phone', opened.phone, 'code', opened.code);
end;
$$;

-- Lo que hay que buscar en WhatsApp. Se mira a lo sumo cada 3 segundos, y durante media hora.
create or replace function public.look_phone_check(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  opened public.phone_checks;
begin
  select * into opened from public.phone_checks where id = p_id for update;
  if opened.id is null then
    return jsonb_build_object('state', 'expired');
  end if;
  if opened.passed_at is not null then
    return jsonb_build_object('state', 'passed');
  end if;
  if opened.created_at < now() - interval '30 minutes' or not exists (select 1 from public.profiles where id = opened.profile_id and phone_normalized = opened.phone) then
    return jsonb_build_object('state', 'expired');
  end if;
  if opened.looked_at > now() - interval '3 seconds' then
    return jsonb_build_object('state', 'waiting');
  end if;
  update public.phone_checks set looked_at = now() where id = p_id;
  return jsonb_build_object('state', 'look', 'phone', opened.phone, 'code', opened.code, 'since', opened.created_at);
end;
$$;

-- Llegó el mensaje desde ese teléfono. Dice "true" solo la primera vez, para contestarle una sola vez.
create or replace function public.pass_phone_check(p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  opened public.phone_checks;
begin
  update public.phone_checks set passed_at = now() where id = p_id and passed_at is null returning * into opened;
  if opened.id is null then
    return false;
  end if;
  update public.profiles set phone_verified_at = now() where id = opened.profile_id and phone_normalized = opened.phone;
  if not found then
    return false;
  end if;
  perform public.open_customer(opened.profile_id);
  return true;
end;
$$;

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
  person public.profiles;
  known uuid;
  customer_code text;
begin
  -- La fila del perfil queda ocupada: dos envíos seguidos no crean dos clientes.
  select * into person from public.profiles where id = account for update;
  if person.id is null or not exists (
    select 1 from auth.users where id = account and email_confirmed_at is not null
  ) then
    raise exception 'ACCOUNT_REQUIRED' using errcode = '42501';
  end if;
  if person.role <> 'customer' then
    raise exception 'STAFF_ACCOUNT' using errcode = '42501';
  end if;
  select id, code into known, customer_code from public.customers where profile_id = account;
  if known is null then
    -- El teléfono es el que confirmó, no el que se escriba aquí.
    if person.phone_verified_at is null or person.phone_normalized is null then
      raise exception 'PHONE_UNVERIFIED' using errcode = '22023';
    end if;
    if exists (select 1 from public.customers where phone = person.phone_normalized and profile_id is not null) then
      raise exception 'PHONE_TAKEN' using errcode = '22023';
    end if;
    select id, code into known, customer_code from public.customers where phone = person.phone_normalized for update;
  end if;
  if known is not null then
    perform public.fill_customer(known, account, nullif(trim(p_last_name), ''), nullif(trim(p_province), ''), nullif(trim(p_municipality), ''), nullif(trim(p_sector), ''), nullif(trim(p_address), ''));
    return customer_code;
  end if;
  update public.profiles set full_name = concat_ws(' ', trim(p_first_name), trim(p_last_name)) where id = account;
  insert into public.customers (first_name, last_name, phone, province, municipality, sector, address, profile_id, created_by)
  values (p_first_name, p_last_name, person.phone_normalized, p_province, p_municipality, p_sector, p_address, account, account)
  returning code into customer_code;
  return customer_code;
end;
$$;

-- Un teléfono sin confirmar no cuenta como "ya tiene cuenta".
create or replace function public.known_customer(p_phone text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  wanted constant text := public.dominican_phone(p_phone);
  headers constant jsonb := nullif(current_setting('request.headers', true), '')::jsonb;
  from_where constant text := md5(coalesce(headers ->> 'cf-connecting-ip', headers ->> 'x-forwarded-for', ''));
  times integer;
  buyer public.customers;
begin
  if wanted is null then
    return null;
  end if;
  -- Nadie puede probar teléfonos sin fin para saber quién es cliente.
  insert into public.phone_lookups as lookup (origin) values (from_where)
  on conflict (origin, since) do update set asked = lookup.asked + 1 returning asked into times;
  delete from public.phone_lookups where since < now() - interval '1 day';
  if times > 60 then
    return null;
  end if;
  select * into buyer from public.customers where phone = wanted;
  if (buyer.profile_id is not null and buyer.profile_id is distinct from (select auth.uid()))
    or exists (select 1 from public.profiles where phone_normalized = wanted and id is distinct from (select auth.uid()) and (role <> 'customer' or phone_verified_at is not null)) then
    return jsonb_build_object('account', true);
  end if;
  if buyer.id is null then
    return null;
  end if;
  return jsonb_build_object('missing', to_jsonb(public.missing_data(buyer)));
end;
$$;

revoke all on function public.forget_phone_check(), public.free_phone(text, uuid), public.create_profile_for_auth_user(), public.open_customer(uuid), public.create_customer_for_verified_user() from public, anon, authenticated;
revoke all on function public.start_phone_check(uuid, text), public.look_phone_check(uuid), public.pass_phone_check(uuid) from public, anon, authenticated;
grant execute on function public.start_phone_check(uuid, text), public.look_phone_check(uuid), public.pass_phone_check(uuid) to service_role;

commit;
notify pgrst, 'reload schema';
select 'LISTO: confirmar el WhatsApp al crear la cuenta' as resultado;
