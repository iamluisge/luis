-- El cliente que solo se acuerda de su teléfono recupera su cuenta: la tienda le manda un código a ese WhatsApp y, con él,
-- actualiza sus datos, su correo y su contraseña. Conserva su código de cliente, sus pedidos y sus Winky puntos.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

create table if not exists public.phone_recoveries (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  phone text not null,
  origin text not null,
  code text not null check (code ~ '^[0-9]{6}$'),
  created_at timestamptz not null default now(),
  sent_at timestamptz not null default now(),
  sends integer not null default 1,
  tries integer not null default 0,
  passed_at timestamptz,
  used_at timestamptz
);
create index if not exists phone_recoveries_phone on public.phone_recoveries (phone, created_at);
create index if not exists phone_recoveries_when on public.phone_recoveries (created_at);
alter table public.phone_recoveries enable row level security;
revoke all on public.phone_recoveries from public, anon, authenticated;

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
  where person.role = 'customer' and (buyer.phone = p_phone or (buyer.id is null and person.phone_normalized = p_phone and person.phone_verified_at is not null))
    and not exists (select 1 from public.profiles staff where staff.phone_normalized = p_phone and staff.role <> 'customer')
  order by buyer.id nulls last limit 1;
$$;

-- Empieza, o con "p_id" manda otra vez el mismo código. "code" solo viene cuando toca mandarlo, y nunca sale del servidor.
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
  account := coalesce(opened.profile_id, public.account_of_phone(wanted));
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

-- Comprueba el código. Al acertar devuelve lo que ya estaba guardado, para no escribirlo todo otra vez.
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
  return jsonb_build_object('state', 'passed', 'saved', (
    select jsonb_build_object('email', account.email, 'full_name', person.full_name, 'first_name', buyer.first_name, 'last_name', buyer.last_name,
      'province', buyer.province, 'municipality', buyer.municipality, 'sector', buyer.sector, 'address', buyer.address)
    from public.profiles person join auth.users account on account.id = person.id left join public.customers buyer on buyer.profile_id = person.id
    where person.id = opened.profile_id));
end;
$$;

-- Guarda los datos nuevos. El correo y la contraseña los cambia después el servidor.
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
  if public.account_of_phone(opened.phone) is distinct from opened.profile_id then
    return jsonb_build_object('state', 'help');
  end if;
  if exists (select 1 from auth.users where email = lower(trim(p_email)) and id <> opened.profile_id) then
    return jsonb_build_object('state', 'taken');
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

-- El acceso ya cambió: el código no vale más, ni ningún otro que se haya pedido para esa cuenta.
create or replace function public.close_phone_recovery(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  account uuid;
begin
  select profile_id into account from public.phone_recoveries where id = p_id;
  update public.phone_recoveries set used_at = now() where profile_id = account and used_at is null;
  -- Quien nunca terminó de crear su cuenta recibe aquí su código de cliente.
  perform public.open_customer(account);
end;
$$;

revoke all on function public.account_of_phone(text), public.start_phone_recovery(text, text, uuid), public.enter_phone_recovery(uuid, text), public.save_phone_recovery(uuid, text, text, jsonb), public.close_phone_recovery(uuid) from public, anon, authenticated;
grant execute on function public.start_phone_recovery(text, text, uuid), public.enter_phone_recovery(uuid, text), public.save_phone_recovery(uuid, text, text, jsonb), public.close_phone_recovery(uuid) to service_role;

commit;
notify pgrst, 'reload schema';
select 'LISTO: recuperar la cuenta con el WhatsApp' as resultado;
