-- Winkel: quien trabaja aquí también puede tener su cuenta de cliente con su mismo teléfono.
-- Antes, si el número estaba en una cuenta del equipo, la página decía «ya tiene una cuenta» y no dejaba recuperarla.
-- Ahora, con el código que le llega a ese WhatsApp, abre una cuenta de cliente aparte. La del equipo no se abre ni cambia de acceso.
-- Va después de 20261229250000_staff_whatsapp_code_and_lunch.sql. Se puede repetir sin problema.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

-- La cuenta de cliente de un teléfono. Las del personal nunca se abren por aquí.
create or replace function public.account_of_phone(p_phone text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select person.id from public.profiles person
  left join public.customers buyer on buyer.profile_id = person.id
  where person.role = 'customer' and (buyer.phone = p_phone or (person.phone_normalized = p_phone and person.phone_verified_at is not null))
    and not exists (select 1 from public.profiles staff where staff.phone_normalized = p_phone and staff.role <> 'customer')
  order by (buyer.phone = p_phone) desc nulls last limit 1;
$$;

-- La cuenta del equipo que tiene ese teléfono, o los datos de cliente de ese teléfono.
create or replace function public.staff_of_phone(p_phone text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select person.id from public.profiles person
  left join public.customers buyer on buyer.profile_id = person.id
  where person.role <> 'customer' and (person.phone_normalized = p_phone or buyer.phone = p_phone)
  order by (person.phone_normalized = p_phone) desc nulls last limit 1;
$$;

create or replace function public.start_phone_recovery(p_phone text, p_origin text, p_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  wanted constant text := public.dominican_phone(p_phone);
  account uuid;
  opened public.phone_recoveries;
begin
  if wanted is null then
    return jsonb_build_object('state', 'phone');
  end if;
  -- De uno en uno: muchas peticiones a la vez no se saltan los límites.
  perform pg_advisory_xact_lock(hashtext('phone_recoveries'));
  delete from public.phone_recoveries where created_at < now() - interval '30 days';
  if p_id is not null then
    select * into opened from public.phone_recoveries where id = p_id and phone = wanted and passed_at is null and tries < 5 and created_at > now() - interval '15 minutes' for update;
    if opened.id is not null and opened.sent_at > now() - interval '55 seconds' then
      return jsonb_build_object('state', 'sent', 'id', opened.id, 'wait', ceil(60 - extract(epoch from now() - opened.sent_at)));
    end if;
  end if;
  account := coalesce(opened.profile_id, public.account_of_phone(wanted), public.staff_of_phone(wanted));
  if account is null then
    return jsonb_build_object('state', 'help');
  end if;
  -- Nadie puede llenar de mensajes a un cliente, ni probar códigos sin fin.
  if (select coalesce(sum(sends), 0) from public.phone_recoveries where phone = wanted and created_at > now() - interval '1 day') >= 6
    or (select coalesce(sum(sends), 0) from public.phone_recoveries where origin = p_origin and created_at > now() - interval '1 day') >= 15
    or (select coalesce(sum(sends), 0) from public.phone_recoveries where created_at > now() - interval '1 hour') >= 80 then
    return jsonb_build_object('state', 'many');
  end if;
  if opened.id is null then
    -- Cada quien que lo pide recibe el suyo: el código que escribe el cliente no le sirve a otro.
    insert into public.phone_recoveries (profile_id, phone, origin, code)
    values (account, wanted, p_origin, lpad((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint % 1000000)::text, 6, '0')) returning * into opened;
  else
    update public.phone_recoveries set sent_at = now(), sends = sends + 1 where id = opened.id returning * into opened;
  end if;
  return jsonb_build_object('state', 'sent', 'id', opened.id, 'wait', 60, 'code', opened.code, 'phone', wanted);
end;
$$;

-- Comprueba el código. "fresh": el número es de alguien del equipo, y lo que sigue es una cuenta de cliente nueva.
create or replace function public.enter_phone_recovery(p_id uuid, p_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  opened public.phone_recoveries;
begin
  select * into opened from public.phone_recoveries where id = p_id for update;
  if opened.id is null or opened.used_at is not null or opened.tries >= 5
    or opened.created_at < now() - (case when opened.passed_at is null then interval '20 minutes' else interval '1 hour' end) then
    return jsonb_build_object('state', 'expired');
  end if;
  if p_code is distinct from opened.code then
    update public.phone_recoveries set tries = tries + 1 where id = p_id;
    return jsonb_build_object('state', case when opened.tries >= 4 then 'expired' else 'wrong' end);
  end if;
  update public.phone_recoveries set passed_at = coalesce(passed_at, now()) where id = p_id;
  if exists (select 1 from public.profiles where id = opened.profile_id and role <> 'customer') then
    -- De la cuenta del equipo no se enseña nada: solo los datos de cliente de ese teléfono, si los hay.
    return jsonb_build_object('state', 'passed', 'fresh', true, 'saved', coalesce((
      select jsonb_build_object('email', null, 'first_name', buyer.first_name, 'last_name', buyer.last_name,
        'province', buyer.province, 'municipality', buyer.municipality, 'sector', buyer.sector, 'address', buyer.address)
      from public.customers buyer where buyer.phone = opened.phone), jsonb_build_object('email', null)));
  end if;
  return jsonb_build_object('state', 'passed', 'saved', (
    select jsonb_build_object('email', account.email, 'full_name', person.full_name, 'first_name', buyer.first_name, 'last_name', buyer.last_name,
      'province', buyer.province, 'municipality', buyer.municipality, 'sector', buyer.sector, 'address', buyer.address)
    from public.profiles person join auth.users account on account.id = person.id left join public.customers buyer on buyer.profile_id = person.id
    where person.id = opened.profile_id));
end;
$$;

-- Guarda los datos nuevos. El correo y la contraseña los cambia después el servidor.
-- "fresh": el número quedó libre para la cuenta de cliente nueva, que el servidor crea enseguida.
create or replace function public.save_phone_recovery(p_id uuid, p_code text, p_email text, p_data jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  entered jsonb := public.enter_phone_recovery(p_id, p_code);
  opened public.phone_recoveries;
begin
  select * into opened from public.phone_recoveries where id = p_id;
  if entered ->> 'state' <> 'passed' or opened.passed_at is null then
    return jsonb_build_object('state', 'expired');
  end if;
  if exists (select 1 from auth.users where email = lower(trim(p_email)) and id <> opened.profile_id)
    or (entered ? 'fresh' and exists (select 1 from auth.users where email = lower(trim(p_email)))) then
    return jsonb_build_object('state', 'taken');
  end if;
  if entered ? 'fresh' then
    if public.account_of_phone(opened.phone) is not null or coalesce(public.staff_of_phone(opened.phone), opened.profile_id) <> opened.profile_id then
      return jsonb_build_object('state', 'help');
    end if;
    -- El teléfono pasa a la cuenta de cliente. A quien trabaja aquí se le sigue avisando al mismo número, por su WhatsApp del equipo.
    update public.profiles set whatsapp = coalesce(whatsapp, public.ten_digits(opened.phone)), phone = null
    where id = opened.profile_id and phone_normalized = opened.phone;
    update public.customers set profile_id = null where phone = opened.phone and profile_id = opened.profile_id;
    return jsonb_build_object('state', 'fresh', 'phone', opened.phone);
  end if;
  if public.account_of_phone(opened.phone) is distinct from opened.profile_id then
    return jsonb_build_object('state', 'help');
  end if;
  update public.customers set
    first_name = p_data ->> 'first_name', last_name = p_data ->> 'last_name',
    province = p_data ->> 'province', municipality = p_data ->> 'municipality',
    sector = p_data ->> 'sector', address = p_data ->> 'address'
  where profile_id = opened.profile_id;
  update public.profiles set full_name = concat_ws(' ', p_data ->> 'first_name', p_data ->> 'last_name') where id = opened.profile_id;
  return jsonb_build_object('state', 'saved', 'account', opened.profile_id, 'phone', opened.phone, 'email', entered -> 'saved' ->> 'email');
end;
$$;

-- La cuenta de cliente nueva ya existe: su WhatsApp quedó probado con el código, y recibe su código de cliente con los datos que acaba de escribir.
create or replace function public.open_fresh_account(p_id uuid, p_code text, p_account uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  opened public.phone_recoveries;
  data jsonb;
begin
  select * into opened from public.phone_recoveries where id = p_id and code = p_code and passed_at is not null and used_at is null for update;
  update public.profiles set phone_verified_at = now() where id = p_account and role = 'customer' and phone_normalized = opened.phone;
  if not found then
    return false;
  end if;
  perform public.open_customer(p_account);
  select raw_user_meta_data into data from auth.users where id = p_account;
  update public.customers set
    first_name = data ->> 'first_name', last_name = data ->> 'last_name',
    province = data ->> 'province', municipality = data ->> 'municipality',
    sector = data ->> 'sector', address = data ->> 'address'
  where profile_id = p_account;
  update public.phone_recoveries set used_at = now() where phone = opened.phone and used_at is null;
  return true;
end;
$$;

-- Los avisos del sistema al dueño siguen llegando aunque su teléfono haya pasado a su cuenta de cliente.
create or replace function public.owner_notice(p_key text, p_body text)
returns table (full_name text, phone text)
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.owner_notices (key) values (p_key) on conflict do nothing;
  if not found then return; end if;
  insert into public.staff_messages (recipient_id, recipient_name, body, sender_name)
  select owner.id, owner.full_name, p_body, 'Winkel' from public.profiles owner where owner.is_owner;
  return query select owner.full_name, coalesce(owner.phone_normalized, owner.whatsapp) from public.profiles owner where owner.is_owner;
end;
$$;

revoke all on function public.account_of_phone(text), public.staff_of_phone(text), public.start_phone_recovery(text, text, uuid), public.enter_phone_recovery(uuid, text), public.save_phone_recovery(uuid, text, text, jsonb), public.open_fresh_account(uuid, text, uuid), public.owner_notice(text, text) from public, anon, authenticated;
grant execute on function public.start_phone_recovery(text, text, uuid), public.enter_phone_recovery(uuid, text), public.save_phone_recovery(uuid, text, text, jsonb), public.open_fresh_account(uuid, text, uuid), public.owner_notice(text, text) to service_role;

commit;
notify pgrst, 'reload schema';
select 'LISTO: cuenta de cliente con el teléfono de alguien del equipo' as resultado;
