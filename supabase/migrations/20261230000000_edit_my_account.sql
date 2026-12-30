-- El cliente modifica los datos de su cuenta: nombre y dirección al momento; el correo y el teléfono, después de confirmarlos
-- con un código. Si el correo o el teléfono ya están registrados, no se cambia. Además puede entrar con su teléfono y su contraseña.
-- Va después de 20261229280000_edit_photos.sql. Se puede repetir sin problema.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

create table if not exists public.account_changes (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('phone', 'email')),
  target text not null,
  code text not null check (code ~ '^[0-9]{6}$'),
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  sends integer not null default 0,
  tries integer not null default 0,
  used_at timestamptz
);
create index if not exists account_changes_person on public.account_changes (profile_id, created_at desc);
create index if not exists account_changes_target on public.account_changes (target, created_at);
alter table public.account_changes enable row level security;
revoke all on public.account_changes from public, anon, authenticated;

-- Lo que el cliente tiene guardado, para corregirlo.
create or replace function public.my_account_data()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('email', account.email, 'phone', buyer.phone, 'first_name', buyer.first_name, 'last_name', buyer.last_name,
    'province', buyer.province, 'municipality', buyer.municipality, 'sector', buyer.sector, 'address', buyer.address)
  from public.customers buyer join auth.users account on account.id = buyer.profile_id join public.profiles person on person.id = account.id
  where buyer.profile_id = (select auth.uid()) and person.role = 'customer';
$$;

create or replace function public.save_my_account_data(p_data jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  account constant uuid := (select auth.uid());
  new_first_name constant text := trim(coalesce(p_data ->> 'first_name', ''));
  new_last_name constant text := trim(coalesce(p_data ->> 'last_name', ''));
  new_sector constant text := trim(coalesce(p_data ->> 'sector', ''));
  new_address constant text := trim(coalesce(p_data ->> 'address', ''));
begin
  if not exists (select 1 from public.profiles where id = account and role = 'customer') then
    raise exception 'ACCOUNT_REQUIRED' using errcode = '42501';
  end if;
  if length(new_first_name) not between 2 and 60 or length(new_last_name) not between 2 and 60 or length(new_sector) not between 2 and 80
    or length(new_address) not between 5 and 250 or coalesce(trim(p_data ->> 'province'), '') = '' or coalesce(trim(p_data ->> 'municipality'), '') = '' then
    raise exception 'INVALID_DATA' using errcode = '22023';
  end if;
  update public.customers buyer set
    first_name = new_first_name, last_name = new_last_name,
    province = trim(p_data ->> 'province'), municipality = trim(p_data ->> 'municipality'),
    sector = new_sector, address = new_address
  where buyer.profile_id = account;
  if not found then
    raise exception 'ACCOUNT_REQUIRED' using errcode = '42501';
  end if;
  update public.profiles set full_name = concat_ws(' ', new_first_name, new_last_name) where id = account;
end;
$$;

-- Si ese correo o teléfono ya es de otra persona, tenga cuenta en la web o solo esté en el sistema.
create or replace function public.contact_taken(p_account uuid, p_kind text, p_target text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case when p_kind = 'email' then exists (select 1 from auth.users where lower(email) = p_target and id <> p_account)
  else exists (select 1 from public.customers where phone = p_target and profile_id is distinct from p_account)
    or exists (select 1 from public.profiles where phone_normalized = p_target and id <> p_account
      and (role <> 'customer' or phone_verified_at is not null or exists (select 1 from public.customers where customers.profile_id = profiles.id))) end;
$$;

-- Empieza el cambio, o manda otra vez el mismo código. "code" solo viene cuando toca mandarlo, y nunca sale del servidor.
create or replace function public.start_account_change(p_account uuid, p_kind text, p_target text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  wanted constant text := case when p_kind = 'phone' then public.dominican_phone(p_target) else lower(trim(p_target)) end;
  opened public.account_changes;
  person public.profiles;
begin
  if p_kind not in ('phone', 'email') then
    raise exception 'INVALID_KIND' using errcode = '22023';
  end if;
  -- De uno en uno: muchas peticiones a la vez no se saltan los límites.
  perform pg_advisory_xact_lock(hashtext('account_changes'));
  select * into person from public.profiles where id = p_account and role = 'customer';
  if person.id is null or not exists (select 1 from public.customers where profile_id = p_account and is_active) then
    return jsonb_build_object('state', 'account');
  end if;
  if wanted is null or (p_kind = 'email' and (length(wanted) > 200 or wanted !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' or public.staff_login(split_part(wanted, '@', 1)) = wanted)) then
    return jsonb_build_object('state', p_kind);
  end if;
  if (p_kind = 'phone' and exists (select 1 from public.customers where profile_id = p_account and phone = wanted))
    or (p_kind = 'email' and exists (select 1 from auth.users where id = p_account and lower(email) = wanted)) then
    return jsonb_build_object('state', 'same');
  end if;
  delete from public.account_changes where created_at < now() - interval '30 days';
  -- También cuenta lo que ya estaba registrado: nadie puede ir probando para saber quién es cliente.
  if (select count(*) from public.account_changes where profile_id = p_account and created_at > now() - interval '1 day') >= 20 then
    return jsonb_build_object('state', 'many');
  end if;
  if public.contact_taken(p_account, p_kind, wanted) then
    insert into public.account_changes (profile_id, kind, target, code, used_at) values (p_account, p_kind, wanted, '000000', now());
    return jsonb_build_object('state', 'taken');
  end if;
  select * into opened from public.account_changes
  where profile_id = p_account and kind = p_kind and target = wanted and used_at is null and tries < 5 and created_at > now() - interval '15 minutes'
  order by created_at desc limit 1;
  if opened.id is not null and opened.sent_at > now() - interval '55 seconds' then
    return jsonb_build_object('state', 'sent', 'id', opened.id, 'target', wanted, 'wait', ceil(60 - extract(epoch from now() - opened.sent_at)));
  end if;
  if (select coalesce(sum(sends), 0) from public.account_changes where profile_id = p_account and created_at > now() - interval '1 day') >= 8
    or (select coalesce(sum(sends), 0) from public.account_changes where target = wanted and created_at > now() - interval '1 day') >= 6
    or (select coalesce(sum(sends), 0) from public.account_changes where kind = p_kind and created_at > now() - interval '1 hour') >= (case when p_kind = 'email' then 30 else 80 end) then
    return jsonb_build_object('state', 'many');
  end if;
  if opened.id is null then
    -- Solo vale el último: al pedir el cambio a otro número o correo, el código de antes se anula.
    update public.account_changes set used_at = now() where profile_id = p_account and kind = p_kind and used_at is null;
    insert into public.account_changes (profile_id, kind, target, code, sent_at, sends)
    values (p_account, p_kind, wanted, lpad((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint % 1000000)::text, 6, '0'), now(), 1) returning * into opened;
  else
    update public.account_changes set sent_at = now(), sends = sends + 1 where id = opened.id returning * into opened;
  end if;
  return jsonb_build_object('state', 'sent', 'id', opened.id, 'target', wanted, 'wait', 60, 'code', opened.code, 'name', person.full_name);
end;
$$;

-- Comprueba el código. El teléfono queda cambiado aquí; el correo lo cambia enseguida el servidor, con la respuesta "passed".
create or replace function public.finish_account_change(p_account uuid, p_id uuid, p_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  opened public.account_changes;
begin
  select * into opened from public.account_changes where id = p_id and profile_id = p_account for update;
  if opened.id is null or opened.used_at is not null or opened.sent_at is null or opened.tries >= 5 or opened.created_at < now() - interval '20 minutes' then
    return jsonb_build_object('state', 'expired');
  end if;
  if p_code is distinct from opened.code then
    update public.account_changes set tries = tries + 1 where id = p_id;
    return jsonb_build_object('state', case when opened.tries >= 4 then 'expired' else 'wrong' end);
  end if;
  -- Alguien pudo registrarlo mientras llegaba el código.
  if public.contact_taken(p_account, opened.kind, opened.target) then
    return jsonb_build_object('state', 'taken');
  end if;
  update public.account_changes set used_at = now() where id = p_id;
  if opened.kind = 'phone' then
    perform public.free_phone(opened.target, p_account);
    update public.customers set phone = opened.target where profile_id = p_account;
    update public.profiles set phone = opened.target where id = p_account;
    update public.profiles set phone_verified_at = now() where id = p_account;
  end if;
  return jsonb_build_object('state', 'passed', 'kind', opened.kind, 'target', opened.target);
exception when unique_violation then
  return jsonb_build_object('state', 'taken');
end;
$$;

-- Entrar con el usuario o con el teléfono. El correo de un cliente solo se entrega a quien también sabe su contraseña.
-- Tras 10 fallos seguidos, ese usuario o teléfono espera 15 minutos o entra con su correo.
create or replace function public.login_email(p_username text, p_password text)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  wanted text := lower(trim(p_username));
  called constant text := case when p_username !~ '[[:alpha:]@]' then public.dominican_phone(p_username) end;
  person uuid;
  account record;
  tries public.login_attempts;
begin
  -- Primero el teléfono: nadie puede ponerse de usuario el número de otro para dejarlo fuera.
  if called is not null then
    person := public.account_of_phone(called);
  end if;
  if person is not null then
    wanted := called;
  else
    select id into person from public.profiles where username = wanted;
  end if;
  select email, encrypted_password into account from auth.users where id = person;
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
revoke all on function public.my_account_data(), public.save_my_account_data(jsonb) from public, anon;
grant execute on function public.my_account_data(), public.save_my_account_data(jsonb) to authenticated;
revoke all on function public.contact_taken(uuid, text, text), public.start_account_change(uuid, text, text), public.finish_account_change(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.start_account_change(uuid, text, text), public.finish_account_change(uuid, uuid, text) to service_role;

commit;
notify pgrst, 'reload schema';
select 'LISTO: el cliente modifica sus datos y entra con su teléfono' as resultado;
