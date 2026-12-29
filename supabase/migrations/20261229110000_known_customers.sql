-- Quien ya era cliente y crea su cuenta en la web: se reconoce por su teléfono, conserva su código y solo se llenan
-- los datos que tenía vacíos. Lo que ya estaba guardado no se cambia, y no se crea dos veces.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

-- Lo que le falta a un cliente. La provincia y el municipio van juntos.
create or replace function public.missing_data(p_customer public.customers)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array_remove(array[
    case when p_customer.last_name is null then 'last_name' end,
    case when p_customer.province is null or p_customer.municipality is null then 'province' end,
    case when p_customer.sector is null then 'sector' end,
    case when p_customer.address is null then 'address' end], null);
$$;

-- Une la cuenta con el cliente y llena solo lo vacío.
create or replace function public.fill_customer(p_customer uuid, p_account uuid, p_last_name text, p_province text, p_municipality text, p_sector text, p_address text)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.customers set
    profile_id = p_account,
    last_name = coalesce(last_name, p_last_name),
    province = case when province is null or municipality is null then coalesce(p_province, province) else province end,
    municipality = case when province is null or municipality is null then case when p_province is null then municipality else p_municipality end else municipality end,
    sector = coalesce(sector, p_sector),
    address = coalesce(address, p_address)
  where id = p_customer;
$$;

create or replace function public.create_customer_for_verified_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  data jsonb := new.raw_user_meta_data;
  customer_phone text := public.dominican_phone(data ->> 'phone');
  known uuid;
begin
  if new.email_confirmed_at is null or customer_phone is null then
    return new;
  end if;
  if exists (select 1 from public.customers where profile_id = new.id) then
    return new;
  end if;
  select id into known from public.customers where phone = customer_phone and profile_id is null for update;
  if known is not null then
    perform public.fill_customer(known, new.id, data ->> 'last_name', data ->> 'province', data ->> 'municipality', data ->> 'sector', data ->> 'address');
  elsif data ->> 'province' is not null then
    insert into public.customers (first_name, last_name, phone, province, municipality, sector, address, profile_id, created_by)
    values (
      data ->> 'first_name', data ->> 'last_name', customer_phone,
      data ->> 'province', coalesce(data ->> 'municipality', data ->> 'sector'),
      data ->> 'sector', data ->> 'address', new.id, new.id
    );
  end if;
  return new;
exception when others then
  -- Un dato incorrecto no debe impedir que la persona verifique su cuenta.
  raise warning 'No se pudo crear el cliente de la cuenta %: %', new.id, sqlerrm;
  return new;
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
  customer_phone text := public.dominican_phone(p_phone);
  account_role text;
  known uuid;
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
  -- Ya tiene su código: solo se llena lo que le falte.
  select id, code into known, customer_code from public.customers where profile_id = account;
  if known is not null then
    perform public.fill_customer(known, account, nullif(trim(p_last_name), ''), nullif(trim(p_province), ''), nullif(trim(p_municipality), ''), nullif(trim(p_sector), ''), nullif(trim(p_address), ''));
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

  select id, code into known, customer_code from public.customers where phone = customer_phone for update;
  if known is not null then
    perform public.fill_customer(known, account, nullif(trim(p_last_name), ''), nullif(trim(p_province), ''), nullif(trim(p_municipality), ''), nullif(trim(p_sector), ''), nullif(trim(p_address), ''));
  else
    insert into public.customers (first_name, last_name, phone, province, municipality, sector, address, profile_id, created_by)
    values (p_first_name, p_last_name, customer_phone, p_province, p_municipality, p_sector, p_address, account, account)
    returning code into customer_code;
  end if;
  return customer_code;
end;
$$;

-- Lo que pregunta la página al escribir el teléfono: si ya es cliente y qué campos le faltan. Nunca dice ningún dato suyo.
create table if not exists public.phone_lookups (
  origin text not null,
  since timestamptz not null default date_trunc('hour', now()),
  asked integer not null default 1,
  primary key (origin, since)
);
alter table public.phone_lookups enable row level security;
revoke all on public.phone_lookups from public, anon, authenticated;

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
  if exists (select 1 from public.profiles where phone_normalized = wanted and id is distinct from (select auth.uid())) then
    return jsonb_build_object('account', true);
  end if;
  select * into buyer from public.customers where phone = wanted;
  if buyer.id is null then
    return null;
  end if;
  return jsonb_build_object('missing', to_jsonb(public.missing_data(buyer)));
end;
$$;

-- A quien ya entró: lo que le falta para poder comprar.
create or replace function public.my_missing_data()
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select public.missing_data(buyer) from public.customers buyer where buyer.profile_id = (select auth.uid()) and buyer.needs_data;
$$;

revoke all on function public.missing_data(public.customers), public.fill_customer(uuid, uuid, text, text, text, text, text), public.create_customer_for_verified_user() from public, anon, authenticated;
revoke all on function public.known_customer(text), public.my_missing_data() from public, anon;
grant execute on function public.known_customer(text) to anon, authenticated;
grant execute on function public.my_missing_data() to authenticated;

commit;
notify pgrst, 'reload schema';
select 'LISTO: clientes que ya estaban registrados' as resultado;
