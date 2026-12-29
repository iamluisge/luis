-- Una limpieza vieja borraba a los 5 minutos la cuenta de quien todavía no había confirmado su correo: el código y el
-- enlace le llegaban a una cuenta que ya no existía. Ahora tiene una hora, igual que el enlace del correo.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
create extension if not exists pg_cron with schema pg_catalog;
select cron.unschedule(jobid) from cron.job where jobname = 'winkel-delete-expired-unverified-customers' or command ilike '%delete from auth.users%';
select cron.schedule('winkel-delete-expired-unverified-customers', '* * * * *', $job$
  delete from auth.users where email_confirmed_at is null and invited_at is null and created_at < now() - interval '1 hour';
$job$);

-- Quien vuelve a la página pide el enlace con su correo: qué cuenta sin confirmar es.
create or replace function public.account_to_confirm(p_email text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select account.id from auth.users account join public.profiles person on person.id = account.id
  where account.email = lower(trim(p_email)) and account.email_confirmed_at is null and person.role = 'customer' limit 1;
$$;
revoke all on function public.account_to_confirm(text) from public, anon, authenticated;
grant execute on function public.account_to_confirm(text) to service_role;
notify pgrst, 'reload schema';
select 'LISTO: una hora para confirmar la cuenta' as resultado;
