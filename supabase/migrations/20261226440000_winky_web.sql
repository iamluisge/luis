-- Winkel: Winky contesta preguntas en la página web, se calcula cuánto tarda la representante
-- y los pedidos próximos a vencer se avisan por WhatsApp.
-- Va después de 20261226430000_return_review.sql. Se puede repetir sin problema.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

-- El aviso de "tu pedido está próximo a vencer" se anota al salir, para mandarlo una sola vez.
grant update (due_contacted_at) on public.customer_orders to service_role;

-- Cuánto tardó una persona en contestarle a cada cliente por WhatsApp.
create table if not exists public.representative_answers (
  ticket_id text not null,
  asked_at timestamptz not null,
  answered_at timestamptz not null check (answered_at >= asked_at),
  primary key (ticket_id, asked_at)
);
create index if not exists representative_answers_recent_idx on public.representative_answers (answered_at desc);
alter table public.representative_answers enable row level security;
revoke all on public.representative_answers from anon, authenticated;

create or replace function public.record_representative_answers(p_answers jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.representative_answers (ticket_id, asked_at, answered_at)
  select ticket, asked, answered
  from jsonb_to_recordset(p_answers) as item(ticket text, asked timestamptz, answered timestamptz)
  where ticket is not null and answered >= asked and answered > now() - interval '30 days'
  on conflict do nothing;
  delete from public.representative_answers where answered_at < now() - interval '60 days';
end;
$$;
revoke all on function public.record_representative_answers(jsonb) from public, anon, authenticated;
grant execute on function public.record_representative_answers(jsonb) to service_role;

-- Preguntas hechas en la página: ponen un tope por persona y por día.
create table if not exists public.web_questions (
  id bigint generated always as identity primary key,
  sender text not null,
  created_at timestamptz not null default now()
);
create index if not exists web_questions_recent_idx on public.web_questions (created_at desc, sender);
alter table public.web_questions enable row level security;
revoke all on public.web_questions from anon, authenticated;

-- Todo lo que Winky necesita para contestar, siempre con lo que hay puesto en el sistema.
-- "allowed" es falso si esa persona, o toda la página, ya preguntó demasiado.
create or replace function public.web_question(p_sender text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  allowed boolean;
begin
  delete from public.web_questions where created_at < now() - interval '2 days';
  allowed := (select count(*) from public.web_questions where sender = p_sender and created_at > now() - interval '1 day') < 60
    and (select count(*) from public.web_questions where created_at > now() - interval '1 hour') < 400;
  if allowed then
    insert into public.web_questions (sender) values (p_sender);
  end if;
  return jsonb_build_object(
    'allowed', allowed,
    'deliver', (
      select coalesce(jsonb_agg(jsonb_build_object('province', province, 'sector', sector, 'days', days) order by province, sector), '[]'::jsonb)
      from (select province, sector, jsonb_agg(weekday order by weekday) as days from public.delivery_days group by province, sector) planned
    ),
    'confirm', (
      select coalesce(jsonb_agg(jsonb_build_object('province', area.province, 'sector', area.sector, 'days', planned.days) order by area.province, area.sector), '[]'::jsonb)
      from public.delivery_route_areas area
      join public.delivery_routes route on route.id = area.route_id and route.is_active
      join (select route_id, jsonb_agg(weekday order by weekday) as days from public.route_days group by route_id) planned on planned.route_id = route.id
    ),
    'rates', (
      select coalesce(jsonb_agg(jsonb_build_object('province', province, 'sector', sector, 'amount', amount) order by province, sector), '[]'::jsonb)
      from public.delivery_rates
    ),
    -- La mitad de los clientes de las últimas dos semanas esperó menos que esto. Con menos de 5 no se calcula.
    'wait_minutes', (
      select case when count(*) >= 5 then round(percentile_cont(0.5) within group (order by extract(epoch from answered_at - asked_at) / 60)) end
      from public.representative_answers where answered_at > now() - interval '14 days'
    ),
    'winky', (select mode = 'on' from public.assistant_settings)
  );
end;
$$;
revoke all on function public.web_question(text) from public, anon, authenticated;
grant execute on function public.web_question(text) to service_role;

notify pgrst, 'reload schema';
commit;

select 'LISTO: Winky en la página y avisos de pedidos por vencer' as resultado;
