-- Un problema resuelto deja de salir en Novedades, y el mismo reporte enviado varias veces cuenta una sola vez.
-- Se puede repetir sin problema. Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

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
  -- Con internet lento se toca «Enviar» varias veces: es el mismo reporte.
  perform pg_advisory_xact_lock(hashtextextended('problem_report:' || md5(origin), 0));
  select * into saved from public.problem_reports
  where sender = md5(origin) and body = trim(p_body) and resolved_at is null and created_at > now() - interval '1 hour'
  order by number desc limit 1;
  if found then
    return jsonb_build_object('id', saved.id, 'number', saved.number);
  end if;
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

-- Los avisos de un reporte, uno por administrador.
create or replace function public.is_notice_of_problem(p_body text, p_number bigint)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_body ~ ('^Problema reportado en la página web N\.º ' || p_number || '(?!\d)');
$$;

-- Al resolverlo se cierran sus avisos; si se vuelve a abrir, regresan.
create or replace function public.close_problem_notices()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.staff_messages set done_at = new.resolved_at
  where (done_at is null) = (new.resolved_at is not null) and public.is_notice_of_problem(body, new.number);
  return null;
end;
$$;
drop trigger if exists problem_resolved on public.problem_reports;
create trigger problem_resolved after update of resolved_at on public.problem_reports
  for each row when ((old.resolved_at is null) <> (new.resolved_at is null)) execute function public.close_problem_notices();

-- Y al revés: si el administrador principal marca el aviso como realizado, el reporte queda resuelto.
create or replace function public.complete_staff_message(p_message uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  closed text;
begin
  update public.staff_messages set done_at = now()
  where id = p_message and done_at is null
    and (recipient_id = (select auth.uid()) or (select public.has_admin_role()))
  returning body into closed;
  if closed like 'Problema reportado en la página web N.º %' and (select public.is_main_admin()) then
    update public.problem_reports
    set resolved_at = now(), resolved_by_name = (select full_name from public.profiles where id = (select auth.uid()))
    where resolved_at is null and public.is_notice_of_problem(closed, number);
  end if;
end;
$$;
revoke all on function public.close_problem_notices(), public.is_notice_of_problem(text, bigint), public.complete_staff_message(uuid) from public, anon, authenticated;
grant execute on function public.complete_staff_message(uuid) to authenticated;

-- Los que ya estaban resueltos.
update public.staff_messages message set done_at = report.resolved_at
from public.problem_reports report
where message.done_at is null and report.resolved_at is not null and public.is_notice_of_problem(message.body, report.number);

commit;
notify pgrst, 'reload schema';
select 'LISTO: los reportes resueltos ya no salen en Novedades' as resultado;
