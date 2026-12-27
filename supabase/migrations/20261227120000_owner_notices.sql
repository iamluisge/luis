-- Avisos del sistema para el dueño: se acaban los correos de Resend o los créditos de OpenAI.
-- Se puede ejecutar más de una vez.
create table if not exists public.owner_notices (
  key text primary key check (length(key) between 1 and 60),
  created_at timestamptz not null default now()
);
alter table public.owner_notices enable row level security;
revoke all on public.owner_notices from public, anon, authenticated;

-- Cada aviso ("key") sale una sola vez: lo deja en Novedades y devuelve a quién escribirle por WhatsApp.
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
  return query select owner.full_name, owner.phone_normalized from public.profiles owner where owner.is_owner;
end;
$$;
revoke all on function public.owner_notice(text, text) from public, anon, authenticated;
grant execute on function public.owner_notice(text, text) to service_role;

notify pgrst, 'reload schema';
