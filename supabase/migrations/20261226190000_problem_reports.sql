-- Los clientes reportan un problema de la página con texto, fotos o videos, con cuenta o sin ella.
begin;

create table public.problem_reports (
  id uuid primary key default gen_random_uuid(),
  number bigint generated always as identity,
  body text not null check (length(trim(body)) between 5 and 2000),
  contact text check (length(contact) <= 120),
  customer_name text,
  -- La página, el equipo y el navegador: ayudan a repetir el problema.
  page text check (length(page) <= 500),
  device text check (length(device) <= 500),
  -- Resumen de la dirección de internet: solo sirve para poner un límite.
  sender text not null,
  created_at timestamptz not null default now(),
  notified_at timestamptz,
  resolved_at timestamptz,
  resolved_by_name text
);
create index problem_reports_sender_idx on public.problem_reports (sender, created_at desc);
alter table public.problem_reports enable row level security;
revoke all on public.problem_reports from anon, authenticated;
grant select on public.problem_reports to authenticated;
create policy "Admins read problem reports" on public.problem_reports for select to authenticated
  using ((select public.has_admin_role()));

create function public.report_problem(p_body text, p_contact text, p_page text, p_device text)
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
  select id, full_name, left(format('Problema reportado en la página web N.º %s: %s — Ábrelo en Ayuda > Problemas reportados.', saved.number, left(saved.body, 600)), 1000), saved.customer_name
  from public.profiles where role = 'admin';
  return jsonb_build_object('id', saved.id, 'number', saved.number);
end;
$$;
revoke all on function public.report_problem(text, text, text, text) from public;
grant execute on function public.report_problem(text, text, text, text) to anon, authenticated;

create function public.admin_resolve_problem(p_report uuid, p_resolved boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin']);
  update public.problem_reports
  set resolved_at = case when p_resolved then now() end,
      resolved_by_name = case when p_resolved then (select full_name from public.profiles where id = (select auth.uid())) end
  where id = p_report;
end;
$$;
revoke all on function public.admin_resolve_problem(uuid, boolean) from public, anon;
grant execute on function public.admin_resolve_problem(uuid, boolean) to authenticated;

-- Para el correo o el WhatsApp a administración: cada reporte sale una vez.
create function public.claim_problem_reports()
returns jsonb
language sql
security definer
set search_path = ''
as $$
  with claimed as (
    update public.problem_reports set notified_at = now()
    where id in (select id from public.problem_reports where notified_at is null and created_at > now() - interval '7 days' order by number limit 20 for update skip locked)
    returning id, number, body, contact, customer_name, page, device
  )
  select coalesce(jsonb_agg(to_jsonb(claimed) order by number), '[]'::jsonb) from claimed;
$$;
revoke all on function public.claim_problem_reports() from public, anon, authenticated;
grant execute on function public.claim_problem_reports() to service_role;

-- Fotos y videos: hasta tres por reporte ("id/1" a "id/3") y solo recién hecho el reporte.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('problem-reports', 'problem-reports', false, 52428800,
  array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'video/mp4', 'video/quicktime', 'video/webm', 'video/3gpp']);
create function public.can_attach_to_report(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_name ~ '^[0-9a-f-]{36}/[1-3]$' and exists (
    select 1 from public.problem_reports where id::text = split_part(p_name, '/', 1) and created_at > now() - interval '30 minutes'
  );
$$;
revoke all on function public.can_attach_to_report(text) from public;
grant execute on function public.can_attach_to_report(text) to anon, authenticated;
create policy "Anyone attaches to a new report" on storage.objects for insert to anon, authenticated
  with check (bucket_id = 'problem-reports' and public.can_attach_to_report(name));
create policy "Admins read report files" on storage.objects for select to authenticated
  using (bucket_id = 'problem-reports' and (select public.has_admin_role()));

commit;
