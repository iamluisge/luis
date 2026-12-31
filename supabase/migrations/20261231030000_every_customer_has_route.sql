-- Todos los clientes tienen que tener ruta: a quien no la tenga le quedan «Datos por completar» y no se le puede
-- hacer un pedido hasta que se le ponga su provincia y municipio, que son los que dan la ruta. No se borra a nadie.
-- Se puede repetir sin problema.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

alter table public.customers add column if not exists without_route boolean not null default false;

create or replace function public.prepare_customer()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  number integer;
begin
  if tg_op = 'INSERT' then
    update public.customer_code_counter set last_number = last_number + 1 where id
    returning last_number into number;
    new.code := 'WIN-' || lpad(number::text, greatest(5, length(number::text)), '0');
  else
    new.code := old.code;
  end if;
  new.first_name := trim(new.first_name);
  new.last_name := nullif(trim(new.last_name), '');
  new.phone := nullif(trim(new.phone), '');
  new.province := nullif(trim(new.province), '');
  new.municipality := nullif(trim(new.municipality), '');
  new.sector := nullif(trim(new.sector), '');
  new.address := nullif(trim(new.address), '');
  if new.phone is not null and new.last_name is not null and new.province is not null
    and new.municipality is not null and new.sector is not null and new.address is not null then
    new.import_note := null;
  end if;
  new.route_id := public.customer_route(new.province, new.municipality, new.imported_route_id);
  new.without_route := exists (select 1 from public.delivery_routes where id = new.route_id and name = 'SIN RUTA');
  new.search_text := public.normalize_place(
    concat_ws(' ', new.code, new.legacy_code, new.first_name, new.last_name, new.phone,
      new.province, new.municipality, new.sector, new.import_note)
  );
  return new;
end;
$$;

update public.customers customer set without_route = true
from public.delivery_routes route
where route.id = customer.route_id and route.name = 'SIN RUTA' and not customer.without_route;

-- "needs_data" se calcula solo: para sumarle la ruta hay que crearla otra vez.
do $$
begin
  if (select pg_catalog.pg_get_expr(value.adbin, value.adrelid) from pg_catalog.pg_attrdef value
      join pg_catalog.pg_attribute field on field.attrelid = value.adrelid and field.attnum = value.adnum
      where field.attrelid = 'public.customers'::regclass and field.attname = 'needs_data') not like '%without_route%' then
    alter table public.customers drop column needs_data;
    alter table public.customers add column needs_data boolean not null generated always as (
      without_route or last_name is null or phone is null or province is null
      or municipality is null or sector is null or address is null
    ) stored;
  end if;
end;
$$;
create index if not exists customers_needs_data_idx on public.customers (created_at desc) where needs_data;

-- Sin ruta, lo que se vuelve a pedir es la provincia con su municipio.
create or replace function public.missing_data(p_customer public.customers)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array_remove(array[
    case when p_customer.last_name is null then 'last_name' end,
    case when p_customer.without_route or p_customer.province is null or p_customer.municipality is null then 'province' end,
    case when p_customer.sector is null then 'sector' end,
    case when p_customer.address is null then 'address' end], null);
$$;

create or replace function public.fill_customer(p_customer uuid, p_account uuid, p_last_name text, p_province text, p_municipality text, p_sector text, p_address text)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.customers set
    profile_id = p_account,
    last_name = coalesce(last_name, p_last_name),
    province = case when without_route or province is null or municipality is null then coalesce(p_province, province) else province end,
    municipality = case when without_route or province is null or municipality is null then case when p_province is null then municipality else p_municipality end else municipality end,
    sector = coalesce(sector, p_sector),
    address = coalesce(address, p_address)
  where id = p_customer;
$$;

create or replace function public.assistant_customer(p_phone text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select jsonb_build_object('name', buyer.first_name, 'state', case
      when not buyer.is_active then 'blocked' when buyer.needs_data then 'incomplete' else 'ok' end,
      'missing', array_remove(array[
        case when buyer.last_name is null then 'Apellido' end, case when buyer.without_route or buyer.province is null then 'Provincia' end,
        case when buyer.without_route or buyer.municipality is null then 'Municipio' end, case when buyer.sector is null then 'Sector' end,
        case when buyer.address is null then 'Dirección (calle, número y alguna referencia)' end
      ], null))
    from public.customers buyer where buyer.phone = p_phone
  ), jsonb_build_object('state', 'new'));
$$;

create or replace function public.assistant_register(
  p_phone text, p_first_name text, p_last_name text,
  p_province text, p_municipality text, p_sector text, p_address text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  buyer public.customers;
begin
  if public.dominican_phone(p_phone) is distinct from p_phone then
    raise exception 'INVALID_PHONE' using errcode = '22023';
  end if;
  select * into buyer from public.customers where phone = p_phone for update;
  if buyer.id is null then
    insert into public.customers (first_name, last_name, phone, province, municipality, sector, address)
    values (p_first_name, p_last_name, p_phone, p_province, p_municipality, p_sector, p_address)
    on conflict (phone) do nothing
    returning * into buyer;
    -- Lo registraron en ese mismo momento por otro lado.
    if buyer.id is null then
      select * into buyer from public.customers where phone = p_phone for update;
    end if;
  end if;
  if not buyer.is_active then
    raise exception 'CUSTOMER_CODE_CANCELLED' using errcode = '22023';
  end if;
  if buyer.needs_data then
    -- El municipio va con su provincia: si falta uno de los dos, o la ruta, se ponen juntos.
    update public.customers set
      last_name = coalesce(last_name, p_last_name),
      province = case when without_route or province is null or municipality is null then coalesce(p_province, province) else province end,
      municipality = case when without_route or province is null or municipality is null then coalesce(p_municipality, municipality) else municipality end,
      sector = coalesce(sector, p_sector), address = coalesce(address, p_address)
    where id = buyer.id returning * into buyer;
  end if;
  return jsonb_build_object('code', buyer.code, 'name', buyer.first_name);
end;
$$;

revoke all on function public.prepare_customer(), public.missing_data(public.customers), public.fill_customer(uuid, uuid, text, text, text, text, text),
  public.assistant_customer(text), public.assistant_register(text, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.assistant_customer(text), public.assistant_register(text, text, text, text, text, text, text) to service_role;

commit;
notify pgrst, 'reload schema';
select 'LISTO: sin ruta van a datos por completar' as resultado,
  (select count(*) from public.customers where without_route) as clientes_sin_ruta,
  (select count(*) from public.customers where without_route and not needs_data) as sin_ruta_y_completos;
