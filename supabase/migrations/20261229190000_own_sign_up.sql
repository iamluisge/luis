-- La tienda crea la cuenta y manda ella los correos de confirmar y de cambiar la contraseña. Antes los mandaba el correo de
-- prueba de Supabase, que deja muy pocos por hora («email rate limit exceeded»).
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

create table if not exists public.sign_up_tries (
  id bigint generated always as identity primary key,
  origin text not null,
  at timestamptz not null default now()
);
create index if not exists sign_up_tries_when on public.sign_up_tries (at);
alter table public.sign_up_tries enable row level security;
revoke all on public.sign_up_tries from public, anon, authenticated;

-- Si ese correo ya tiene cuenta: "new", "taken" o "pending" (creada y sin confirmar). Lleva la cuenta para que un robot no cree cuentas sin fin.
create or replace function public.start_sign_up(p_email text, p_phone text, p_origin text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  wanted constant text := public.dominican_phone(p_phone);
  account record;
begin
  delete from public.sign_up_tries where at < now() - interval '1 day';
  if (select count(*) from public.sign_up_tries where origin = p_origin and at > now() - interval '1 hour') >= 20
    or (select count(*) from public.sign_up_tries where at > now() - interval '1 hour') >= 200 then
    return jsonb_build_object('state', 'many');
  end if;
  insert into public.sign_up_tries (origin) values (p_origin);
  select users.id, users.email_confirmed_at, person.phone_normalized, person.role into account
  from auth.users users left join public.profiles person on person.id = users.id where users.email = lower(trim(p_email)) limit 1;
  if account.id is not null and (account.email_confirmed_at is not null or account.role is distinct from 'customer') then
    return jsonb_build_object('state', 'taken');
  end if;
  if wanted is null then
    return jsonb_build_object('state', 'phone');
  end if;
  if exists (select 1 from public.customers where phone = wanted and profile_id is not null and profile_id is distinct from account.id)
    or exists (select 1 from public.profiles where phone_normalized = wanted and id is distinct from account.id and (role <> 'customer' or phone_verified_at is not null)) then
    return jsonb_build_object('state', 'phone_taken');
  end if;
  if account.id is not null then
    return jsonb_build_object('state', 'pending', 'id', account.id, 'same_phone', account.phone_normalized is not distinct from wanted);
  end if;
  return jsonb_build_object('state', 'new');
end;
$$;

-- Para cambiar la contraseña olvidada: la cuenta de ese correo, si se le puede mandar otro enlace.
create or replace function public.start_recovery(p_email text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  account uuid;
begin
  select id into account from auth.users where email = lower(trim(p_email)) and email_confirmed_at is not null limit 1;
  if account is null
    or exists (select 1 from public.email_checks where profile_id = account and sent_at > now() - interval '55 seconds')
    or (select count(*) from public.email_checks where profile_id = account and sent_at > now() - interval '1 day') >= 8 then
    return null;
  end if;
  insert into public.email_checks (profile_id) values (account);
  return account;
end;
$$;

revoke all on function public.start_sign_up(text, text, text), public.start_recovery(text) from public, anon, authenticated;
grant execute on function public.start_sign_up(text, text, text), public.start_recovery(text) to service_role;

commit;
notify pgrst, 'reload schema';
select 'LISTO: la tienda crea la cuenta y manda los correos' as resultado;
