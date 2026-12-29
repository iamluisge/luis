-- Al crear la cuenta en la web, la tienda le manda un código al WhatsApp del cliente y él lo escribe en la página.
-- El enlace para confirmar el correo también se cuenta aquí, para que nadie lo pida sin fin.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

-- "sent_at" es cuándo se mandó: los códigos de antes se veían en la página y ya no valen.
alter table public.phone_checks add column if not exists sent_at timestamptz;
alter table public.phone_checks add column if not exists sends integer not null default 0;
alter table public.phone_checks add column if not exists tries integer not null default 0;
create index if not exists phone_checks_phone on public.phone_checks (phone, created_at);

-- Dice qué mandar y a quién. "code" solo viene cuando toca mandarlo, y nunca sale del servidor.
create or replace function public.send_phone_code(p_account uuid, p_phone text default null, p_again boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  person public.profiles;
  wanted text := public.dominican_phone(p_phone);
  opened public.phone_checks;
  must_send boolean := false;
begin
  select * into person from public.profiles where id = p_account and role = 'customer' for update;
  if person.id is null then
    raise exception 'ACCOUNT_REQUIRED' using errcode = '42501';
  end if;
  if p_phone is not null and wanted is null then
    raise exception 'INVALID_PHONE' using errcode = '22023';
  end if;
  if wanted is not null and wanted is distinct from person.phone_normalized then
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

  select * into opened from public.phone_checks
  where profile_id = p_account and phone = person.phone_normalized and passed_at is null and sent_at is not null and tries < 5 and created_at > now() - interval '15 minutes'
  order by created_at desc limit 1;
  if opened.id is null or (coalesce(p_again, false) and opened.sent_at <= now() - interval '55 seconds') then
    -- Ni una cuenta, ni muchas para el mismo teléfono, ni un robot pueden llenar de mensajes a nadie.
    if (select coalesce(sum(sends), 0) from public.phone_checks where profile_id = p_account and created_at > now() - interval '1 day') >= 6
      or (select coalesce(sum(sends), 0) from public.phone_checks where phone = person.phone_normalized and created_at > now() - interval '1 day') >= 8
      or (select coalesce(sum(sends), 0) from public.phone_checks where created_at > now() - interval '1 hour') >= 150 then
      raise exception 'TOO_MANY' using errcode = '22023';
    end if;
    must_send := true;
    if opened.id is null then
      insert into public.phone_checks (profile_id, phone, code, sent_at, sends)
      values (p_account, person.phone_normalized, lpad((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint % 1000000)::text, 6, '0'), now(), 1) returning * into opened;
    else
      -- El mismo código: así vale cualquiera de los dos mensajes.
      update public.phone_checks set sent_at = now(), sends = sends + 1 where id = opened.id returning * into opened;
    end if;
  end if;
  return jsonb_build_object('id', opened.id, 'phone', opened.phone, 'wait', greatest(0, ceil(60 - extract(epoch from now() - opened.sent_at))))
    || case when must_send then jsonb_build_object('code', opened.code, 'name', person.full_name) else '{}'::jsonb end;
end;
$$;

-- El código que escribió el cliente. Con cinco intentos malos hay que pedir otro.
create or replace function public.enter_phone_code(p_id uuid, p_code text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  opened public.phone_checks;
begin
  select * into opened from public.phone_checks where id = p_id for update;
  if opened.passed_at is not null then
    return 'passed';
  end if;
  if opened.id is null or opened.sent_at is null or opened.tries >= 5 or opened.created_at < now() - interval '20 minutes'
    or not exists (select 1 from public.profiles where id = opened.profile_id and phone_normalized = opened.phone) then
    return 'expired';
  end if;
  if p_code is distinct from opened.code then
    update public.phone_checks set tries = tries + 1 where id = p_id;
    return case when opened.tries >= 4 then 'expired' else 'wrong' end;
  end if;
  perform public.pass_phone_check(p_id);
  return 'passed';
end;
$$;

-- El enlace del correo: uno por minuto y ocho al día por cuenta.
create table if not exists public.email_checks (
  id bigint generated always as identity primary key,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  sent_at timestamptz not null default now()
);
create index if not exists email_checks_person on public.email_checks (profile_id, sent_at desc);
alter table public.email_checks enable row level security;
revoke all on public.email_checks from public, anon, authenticated;
create or replace function public.start_email_check(p_account uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1 from public.profiles where id = p_account and role = 'customer' for update;
  if not found then
    return 'unknown';
  end if;
  if exists (select 1 from auth.users where id = p_account and email_confirmed_at is not null) then
    return 'confirmed';
  end if;
  if exists (select 1 from public.email_checks where profile_id = p_account and sent_at > now() - interval '55 seconds') then
    return 'wait';
  end if;
  if (select count(*) from public.email_checks where profile_id = p_account and sent_at > now() - interval '1 day') >= 8 then
    return 'many';
  end if;
  insert into public.email_checks (profile_id) values (p_account);
  return 'send';
end;
$$;

revoke all on function public.send_phone_code(uuid, text, boolean), public.enter_phone_code(uuid, text), public.start_email_check(uuid) from public, anon, authenticated;
grant execute on function public.send_phone_code(uuid, text, boolean), public.enter_phone_code(uuid, text), public.start_email_check(uuid) to service_role;
-- La forma de antes, en que el cliente mandaba el código, ya no se usa.
revoke all on function public.start_phone_check(uuid, text), public.look_phone_check(uuid), public.pass_phone_check(uuid) from service_role;

commit;
notify pgrst, 'reload schema';
select 'LISTO: el código llega al WhatsApp del cliente' as resultado;
