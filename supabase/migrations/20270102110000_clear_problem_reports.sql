-- El aviso de un problema de la página dice lo que escribió el cliente, quién es y cómo contactarlo.
create or replace function public.report_problem(p_body text, p_contact text, p_page text, p_device text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  account uuid := (select auth.uid());
  origin text := coalesce(account::text,
    split_part(coalesce(nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-forwarded-for', ''), ',', 1));
  saved public.problem_reports;
begin
  if (select count(*) from public.problem_reports where sender = md5(origin) and created_at > now() - interval '1 day') >= 5
    or (select count(*) from public.problem_reports where created_at > now() - interval '1 hour') >= 60
  then
    raise exception 'TOO_MANY_REPORTS' using errcode = '22023';
  end if;
  insert into public.problem_reports (body, contact, customer_name, page, device, sender)
  values (
    trim(p_body), coalesce(nullif(trim(p_contact), ''), (select phone from public.customers where profile_id = account)),
    coalesce(
      (select concat_ws(' ', first_name, last_name) || ' · ' || code from public.customers where profile_id = account),
      (select full_name from public.profiles where id = account)
    ),
    left(p_page, 500), left(p_device, 500), md5(origin)
  ) returning * into saved;
  insert into public.staff_messages (recipient_id, recipient_name, body, sender_name)
  select id, full_name, left(
      format(E'Problema reportado en la página web N.º %s\n\nEsto escribió:\n«%s»\n\nContacto: %s', saved.number, left(saved.body, 600), coalesce(saved.contact, 'no dejó'))
      -- Las fotos y los videos solo los abre el administrador principal.
      || case when is_owner then E'\n\nSi mandó fotos o videos, están en Ayuda > Problemas reportados.' else '' end, 1000),
    coalesce(saved.customer_name, 'Alguien sin cuenta')
  from public.profiles where role = 'admin';
  return jsonb_build_object('id', saved.id, 'number', saved.number);
end;
$$;
revoke all on function public.report_problem(text, text, text, text) from public;
grant execute on function public.report_problem(text, text, text, text) to anon, authenticated;

select 'LISTO: los avisos de problemas ya dicen lo que escribió el cliente' as resultado;
