-- Clientes traídos del sistema anterior: pueden entrar con datos por completar,
-- pero no se les puede hacer un pedido hasta que estén completos.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run una sola vez.
begin;

update public.delivery_routes set name = 'SANTIAGO 2'
where name = 'SAN JOSE SABANA IGLESIA JANICO';

alter table public.customers
  alter column last_name drop not null,
  alter column phone drop not null,
  alter column province drop not null,
  alter column municipality drop not null,
  alter column sector drop not null,
  alter column address drop not null,
  add column legacy_code text unique,
  add column imported_route_id uuid references public.delivery_routes(id),
  add column import_note text;
alter table public.customers
  add column needs_data boolean not null generated always as (
    last_name is null or phone is null or province is null
    or municipality is null or sector is null or address is null
  ) stored;
-- Quien se registra de nuevo sigue obligado a dar todos los datos.
alter table public.customers
  add constraint customers_required_data check (
    legacy_code is not null or (
      last_name is not null and phone is not null and province is not null
      and municipality is not null and sector is not null and address is not null
    )
  );
create index customers_needs_data_idx on public.customers (created_at desc) where needs_data;

-- La regla de la zona manda; si no hay, se usa la ruta del listado anterior.
create or replace function public.customer_route(p_province text, p_municipality text, p_imported uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_imported is not null and (
      p_municipality is null
      or resolved.id = (select id from public.delivery_routes where name = 'SIN RUTA')
    ) then p_imported
    else resolved.id
  end
  from (select public.resolve_delivery_route(p_province, p_municipality) as id) resolved;
$$;
revoke all on function public.customer_route(text, text, uuid) from public, anon, authenticated;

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
    update public.customer_code_counter set last_number = last_number + 1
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
  new.search_text := public.normalize_place(
    concat_ws(' ', new.code, new.legacy_code, new.first_name, new.last_name, new.phone,
      new.province, new.municipality, new.sector, new.import_note)
  );
  return new;
end;
$$;

create or replace function public.reassign_customer_routes()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.customers
  set province = province
  where route_id is distinct from public.customer_route(province, municipality, imported_route_id);
  return null;
end;
$$;

create or replace function public.prepare_customer_order()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  incomplete boolean;
begin
  if tg_op = 'INSERT' then
    select needs_data into incomplete
    from public.customers where id = new.customer_id and is_active for update;
    if not found then
      raise exception 'CUSTOMER_CODE_CANCELLED' using errcode = '23514';
    end if;
    if incomplete then
      raise exception 'CUSTOMER_DATA_INCOMPLETE' using errcode = '23514';
    end if;
    new.resolved_at := case when new.status = 'pending' then null else clock_timestamp() end;
  elsif new.status is distinct from old.status then
    new.resolved_at := case when new.status = 'pending' then null else clock_timestamp() end;
  end if;
  return new;
end;
$$;

-- Recibe el listado por partes. Repetir la carga no duplica: un cliente ya
-- cargado solo recibe la ruta y los datos que todavía le falten.
create or replace function public.admin_import_customers(p_rows jsonb)
returns table (added integer, updated integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  item jsonb;
  existing public.customers;
  route uuid;
  new_phone text;
  phone_owner text;
  note text;
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) > 500 then
    raise exception 'INVALID_IMPORT' using errcode = '22023';
  end if;
  added := 0;
  updated := 0;
  -- El contador se bloquea antes que nada para que dos cargas no se crucen.
  perform 1 from public.customer_code_counter for update;

  for item in select value from jsonb_array_elements(p_rows) loop
    select id into route from public.delivery_routes where name = item ->> 'route';
    if route is null then
      raise exception 'UNKNOWN_ROUTE: %', item ->> 'route' using errcode = '22023';
    end if;
    select * into existing from public.customers where legacy_code = item ->> 'code';

    new_phone := public.dominican_phone(item ->> 'phone');
    note := case when nullif(item ->> 'raw_phone', '') is not null
      then 'Teléfono no válido en el listado anterior: ' || (item ->> 'raw_phone') end;
    if new_phone is not null then
      phone_owner := null;
      select code into phone_owner from public.customers
      where phone = new_phone and id is distinct from existing.id;
      if phone_owner is not null then
        note := 'Teléfono repetido: ' || new_phone || ' ya lo tiene ' || phone_owner;
        new_phone := null;
      end if;
    end if;

    if existing.id is null then
      insert into public.customers (
        legacy_code, first_name, last_name, phone, province, municipality, sector, address,
        imported_route_id, import_note, created_by
      ) values (
        item ->> 'code', item ->> 'first', item ->> 'last', new_phone, item ->> 'province',
        item ->> 'municipality', item ->> 'sector', item ->> 'address', route, note, (select auth.uid())
      );
      added := added + 1;
    else
      update public.customers c
      set imported_route_id = route,
          last_name = coalesce(c.last_name, nullif(item ->> 'last', '')),
          phone = coalesce(c.phone, new_phone),
          municipality = case when c.province is null then nullif(item ->> 'municipality', '') else c.municipality end,
          province = coalesce(c.province, nullif(item ->> 'province', '')),
          sector = coalesce(c.sector, nullif(item ->> 'sector', '')),
          address = coalesce(c.address, nullif(item ->> 'address', ''))
      where c.id = existing.id;
      updated := updated + 1;
    end if;
  end loop;
  return next;
end;
$$;
revoke all on function public.admin_import_customers(jsonb) from public, anon;
grant execute on function public.admin_import_customers(jsonb) to authenticated;

-- Quien ya estaba en el listado y se registra en la web conserva su código y
-- completa los datos que le faltaban.
create or replace function public.create_customer_for_verified_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  data jsonb := new.raw_user_meta_data;
  customer_phone text := public.dominican_phone(data ->> 'phone');
begin
  if new.email_confirmed_at is null or customer_phone is null or data ->> 'province' is null then
    return new;
  end if;
  if exists (select 1 from public.customers where profile_id = new.id) then
    return new;
  end if;
  update public.customers c
  set profile_id = new.id,
      last_name = coalesce(c.last_name, data ->> 'last_name'),
      province = case when c.needs_data then data ->> 'province' else c.province end,
      municipality = case when c.needs_data then data ->> 'municipality' else c.municipality end,
      sector = case when c.needs_data then data ->> 'sector' else c.sector end,
      address = case when c.needs_data then data ->> 'address' else c.address end
  where c.phone = customer_phone and c.profile_id is null;
  if not found then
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

commit;
