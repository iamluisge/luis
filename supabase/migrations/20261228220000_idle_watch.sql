-- Cinco minutos sin actividad en el sistema: Winky pregunta qué pasa. Al minuto sin respuesta se cierra la sesión y
-- ese tiempo cuenta como no trabajado, desde que dejó de trabajar hasta que vuelva a entrar. Al entrar ve cuánto fue y lo firma.
-- El administrador principal puede perdonarlo.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

create table if not exists public.staff_activity (
  profile_id uuid primary key references public.profiles(id) on delete cascade,
  seen_at timestamptz not null default now()
);
create table if not exists public.staff_idle (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  day date not null,
  -- Desde cuándo no hacía nada, cuándo preguntó Winky y cuándo contestó.
  since timestamptz not null,
  asked_at timestamptz not null default now(),
  answered_at timestamptz,
  answer text check (length(answer) between 3 and 300),
  forgiven boolean not null default false
);
-- Cuándo volvió a entrar después de que se le cerró la sesión, y su firma de que vio el aviso.
alter table public.staff_idle
  add column if not exists returned_at timestamptz,
  -- El dueño no aceptó la respuesta: se descuenta desde que dejó de trabajar.
  add column if not exists charged boolean not null default false,
  add column if not exists signature text check (signature like 'data:image/png;base64,%' and length(signature) <= 300000);
create index if not exists staff_idle_person on public.staff_idle (profile_id, day);
create index if not exists staff_idle_day on public.staff_idle (day);
-- Lo último en lo que trabajó cada quien. Repetir lo mismo una y otra vez no cuenta como trabajo nuevo.
create table if not exists public.staff_work (
  profile_id uuid not null references public.profiles(id) on delete cascade,
  item text not null,
  at timestamptz not null default now(),
  primary key (profile_id, item)
);
alter table public.staff_work enable row level security;
revoke all on public.staff_work from public, anon, authenticated;
alter table public.staff_activity enable row level security;
alter table public.staff_idle enable row level security;
revoke all on public.staff_activity, public.staff_idle from public, anon, authenticated;

-- La primera vez que marcó algo después de esa hora: salir a almorzar o irse termina la cuenta.
create or replace function public.next_mark(p_profile uuid, p_day date, p_after timestamptz)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select min(marks.at) from public.staff_attendance mark
  cross join lateral (values (mark.lunch_out_at), (mark.lunch_in_at), (mark.left_at)) as marks(at)
  where mark.profile_id = p_profile and mark.day = p_day and marks.at > p_after;
$$;

create or replace function public.store_closes(p_day date)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select (p_day + coalesce((select closes from public.closed_days where day = p_day), config.closes)) at time zone 'America/Santo_Domingo' from public.attendance_settings config;
$$;

-- Los minutos que se descuentan. Si no contestó a tiempo: los cinco sin trabajar, el de espera y lo que siga, hasta que
-- volvió a entrar, marcó o cerró la tienda. Si contestó a tiempo no se descuenta nada, a menos que el dueño lo decida.
create or replace function public.idle_minutes(p_idle public.staff_idle)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select case when p_idle.forgiven or (not p_idle.charged and p_idle.returned_at is null and (p_idle.answered_at is not null or p_idle.asked_at > now() - interval '1 minute')) then 0 else greatest(0, floor(extract(epoch from
    least(coalesce(p_idle.returned_at, p_idle.answered_at, now()), public.store_closes(p_idle.day), public.next_mark(p_idle.profile_id, p_idle.day, p_idle.asked_at))
    - p_idle.since) / 60))::integer end;
$$;

drop function if exists public.staff_active();
-- Contestar o firmar también cuenta: vuelve a tener sus cinco minutos.
create or replace function public.staff_worked(p_profile uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.staff_activity as activity (profile_id) values (p_profile)
  on conflict (profile_id) do update set seen_at = now();
$$;

-- Trabajar es guardar algo: un apartado, un cliente, un pedido, un producto, un paquete, un pago…
-- Mover el mouse, entrar y salir de las pantallas o guardar sin cambiar nada no cuenta.
create or replace function public.note_staff_work()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  ignored constant text[] := '{updated_at,updated_by,search_text}';
  now_row constant jsonb := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  who constant uuid := coalesce((select auth.uid()), (now_row ->> 'queued_by')::uuid);
  what text;
begin
  if who is null or current_setting('winkel.worked', true) = who::text or not public.works_in_store(who) then
    return null;
  end if;
  if tg_op = 'UPDATE' and to_jsonb(new) - ignored = to_jsonb(old) - ignored then
    return null;
  end if;
  what := tg_table_name || ':' || coalesce(
    (now_row ->> 'order_id') || ':' || coalesce(now_row ->> 'variant_id', now_row ->> 'position'), now_row ->> 'id',
    (now_row ->> 'product_id') || ':' || (now_row ->> 'min_quantity'), now_row ->> 'product_id', md5((now_row - ignored)::text));
  -- Quitar y volver a poner lo mismo, o cambiarlo de un lado a otro, solo cuenta una vez cada media hora.
  insert into public.staff_work as work (profile_id, item) values (who, what)
  on conflict (profile_id, item) do update set at = now() where work.at < now() - interval '30 minutes';
  if found then
    delete from public.staff_work where profile_id = who and at < now() - interval '1 day';
    perform public.staff_worked(who);
    perform set_config('winkel.worked', who::text, true);
  end if;
  return null;
exception when others then
  -- Llevar esta cuenta nunca puede dañar el trabajo de verdad.
  raise warning 'No se pudo anotar el trabajo: %', sqlerrm;
  return null;
end;
$$;

do $$
declare
  worked text;
begin
  foreach worked in array array['customers', 'customer_orders', 'customer_order_items', 'customer_order_deposits', 'customer_order_payments', 'customer_credits', 'order_packages',
    'order_returns', 'order_return_items', 'delivery_dispatches', 'delivery_settlements', 'delivery_attempts', 'delivery_expenses', 'delivery_rates', 'delivery_routes', 'delivery_route_areas', 'route_days',
    'inventory_products', 'inventory_variants', 'inventory_variant_images', 'inventory_wholesale_tiers', 'inventory_product_costs', 'purchases', 'purchase_items', 'suppliers',
    'promotions', 'promotion_products', 'coupons', 'expenses', 'recurring_expenses', 'product_reviews', 'problem_reports', 'invoice_revocations', 'whatsapp_queue'] loop
    execute format('drop trigger if exists note_staff_work on public.%I', worked);
    execute format('create trigger note_staff_work after insert or update or delete on public.%I for each row execute function public.note_staff_work()', worked);
  end loop;
end;
$$;

-- Cuándo escribió su contraseña por última vez: renovar la sesión no la cambia.
create or replace function public.signed_in_at()
returns timestamptz
language sql
stable
set search_path = ''
as $$
  select coalesce(max(to_timestamp((method ->> 'timestamp')::double precision)), now())
  from jsonb_array_elements(case when jsonb_typeof((select auth.jwt()) -> 'amr') = 'array' then (select auth.jwt()) -> 'amr' else '[]'::jsonb end) as method
  where jsonb_typeof(method) = 'object';
$$;

-- Lo que le toca a quien abrió el sistema: "expired", cerrarle la sesión; "sign", el tiempo que tiene que firmar;
-- "due", preguntarle qué pasa. "p_ask" es que la pregunta ya está en su pantalla: desde ahí corre el minuto.
create or replace function public.staff_idle_check(p_ask boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me constant uuid := (select auth.uid());
  today constant date := public.store_day();
  entered constant timestamptz := public.signed_in_at();
  mark public.staff_attendance;
  pending public.staff_idle;
  owed public.staff_idle;
  answer jsonb := '{}';
  quiet_since timestamptz;
begin
  if me is null or not public.works_in_store(me) then
    return null;
  end if;
  insert into public.staff_activity (profile_id, seen_at)
  values (me, coalesce((select came_at from public.staff_attendance where profile_id = me and day = today), now())) on conflict do nothing;
  -- Dos pantallas a la vez no preguntan dos veces.
  select seen_at into quiet_since from public.staff_activity where profile_id = me for update;

  -- No contestó a tiempo: el tiempo corre hasta que entra otra vez con su contraseña.
  update public.staff_idle set returned_at = entered
  where profile_id = me and answered_at is null and returned_at is null and asked_at <= now() - interval '1 minute' and entered > asked_at + interval '1 minute';
  if exists (select 1 from public.staff_idle where profile_id = me and answered_at is null and returned_at is null and asked_at <= now() - interval '1 minute') then
    return jsonb_build_object('expired', true);
  end if;
  -- Menos de un minuto, o ya perdonado: no hay nada que firmar.
  update public.staff_idle idle set answered_at = now()
  where idle.profile_id = me and idle.answered_at is null and idle.returned_at is not null and public.idle_minutes(idle) = 0;
  select * into owed from public.staff_idle where profile_id = me and answered_at is null and returned_at is not null order by asked_at limit 1;
  if owed.id is not null then
    answer := jsonb_build_object('sign', jsonb_build_object('id', owed.id, 'day', owed.day, 'since', owed.since, 'returned', owed.returned_at, 'minutes', public.idle_minutes(owed)));
  end if;

  -- Solo se pregunta mientras está trabajando: ya llegó, no está almorzando ni se ha ido, y la tienda está abierta.
  if now() < public.store_closes(today)
    and now() >= (select (today + opens) at time zone 'America/Santo_Domingo' from public.attendance_settings)
    and exists (select 1 from public.attendance_days(me, today, today) where state = 'working') then
    select * into pending from public.staff_idle where profile_id = me and answered_at is null and returned_at is null order by asked_at desc limit 1;
    if pending.id is null then
      select * into mark from public.staff_attendance where profile_id = me and day = today;
      quiet_since := greatest(quiet_since, mark.came_at, mark.lunch_in_at, (select max(greatest(answered_at, returned_at)) from public.staff_idle where profile_id = me and day = today),
        (select (today + opens) at time zone 'America/Santo_Domingo' from public.attendance_settings));
      if quiet_since <= now() - interval '5 minutes' then
        answer := answer || jsonb_build_object('due', true);
        if coalesce(p_ask, false) then
          insert into public.staff_idle (profile_id, day, since) values (me, today, quiet_since) returning * into pending;
        end if;
      end if;
    end if;
    if pending.id is not null then
      answer := answer || jsonb_build_object('due', true, 'id', pending.id, 'waited', extract(epoch from now() - pending.asked_at));
    end if;
  end if;
  return nullif(answer, '{}'::jsonb);
end;
$$;

-- Contestó dentro del minuto (con unos segundos de más por la conexión): no se descuenta nada.
drop function if exists public.staff_idle_answer(uuid, text);
create function public.staff_idle_answer(p_id uuid, p_answer text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if length(trim(coalesce(p_answer, ''))) not between 3 and 300 then
    raise exception 'ANSWER_REQUIRED' using errcode = '22023';
  end if;
  update public.staff_idle set answered_at = now(), answer = trim(p_answer)
  where id = p_id and profile_id = (select auth.uid()) and answered_at is null and returned_at is null and asked_at > now() - interval '70 seconds';
  if not found then
    raise exception 'TOO_LATE' using errcode = '22023';
  end if;
  perform public.staff_worked((select auth.uid()));
end;
$$;

-- Volvió a entrar: dice qué hacía y firma que vio el tiempo que se le descuenta.
create or replace function public.staff_idle_sign(p_id uuid, p_answer text, p_signature text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if length(trim(coalesce(p_answer, ''))) not between 3 and 300 then
    raise exception 'ANSWER_REQUIRED' using errcode = '22023';
  end if;
  if p_signature is null then
    raise exception 'SIGNATURE_REQUIRED' using errcode = '22023';
  end if;
  update public.staff_idle set answered_at = now(), answer = trim(p_answer), signature = p_signature
  where id = p_id and profile_id = (select auth.uid()) and answered_at is null and returned_at is not null;
  if not found then
    raise exception 'NOT_FOUND' using errcode = '22023';
  end if;
  perform public.staff_worked((select auth.uid()));
end;
$$;

-- El administrador principal ve las de todos; cada empleado, las suyas.
drop function if exists public.staff_idle_list();
create function public.staff_idle_list()
returns table (id uuid, name text, day date, since timestamptz, asked_at timestamptz, answered_at timestamptz, returned_at timestamptz, signed boolean, answer text, forgiven boolean, charged boolean, minutes integer, paid boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select idle.id, person.full_name, idle.day, idle.since, idle.asked_at, idle.answered_at, idle.returned_at, idle.signature is not null, idle.answer, idle.forgiven, idle.charged, public.idle_minutes(idle),
    exists (select 1 from public.staff_payroll paid where paid.profile_id = idle.profile_id and idle.day between paid.starts and public.period_end(paid.starts))
  from public.staff_idle idle join public.profiles person on person.id = idle.profile_id
  where idle.day > public.store_day() - 16
    and (idle.profile_id = (select auth.uid()) or exists (select 1 from public.profiles where profiles.id = (select auth.uid()) and is_owner))
  order by idle.asked_at desc limit 300;
$$;

create or replace function public.staff_idle_signature(p_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select signature from public.staff_idle
  where id = p_id and (profile_id = (select auth.uid()) or exists (select 1 from public.profiles where id = (select auth.uid()) and is_owner));
$$;

-- Las justificaciones que el administrador principal todavía no ha aceptado ni rechazado.
create or replace function public.pending_excuses()
returns table (id uuid, name text, answer text)
language sql
stable
security definer
set search_path = ''
as $$
  select idle.id, person.full_name, idle.answer
  from public.staff_idle idle join public.profiles person on person.id = idle.profile_id
  where exists (select 1 from public.profiles where profiles.id = (select auth.uid()) and is_owner)
    and idle.answer is not null and not idle.forgiven and not idle.charged and idle.day > public.store_day() - 16
    and not exists (select 1 from public.staff_payroll paid where paid.profile_id = idle.profile_id and idle.day between paid.starts and public.period_end(paid.starts))
  order by idle.answered_at desc;
$$;
revoke all on function public.pending_excuses() from public, anon;
grant execute on function public.pending_excuses() to authenticated;

-- "p_verdict": 'forgiven' acepta la justificación y no se descuenta; 'charged' la rechaza y se descuenta desde que
-- dejó de trabajar; null la deja otra vez sin decidir.
drop function if exists public.owner_judge_idle(uuid, text);
create or replace function public.owner_judge_idle(p_id uuid, p_verdict text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_owner();
  if p_verdict not in ('forgiven', 'charged') then
    raise exception 'INVALID_VERDICT' using errcode = '22023';
  end if;
  if exists (select 1 from public.staff_idle idle join public.staff_payroll paid on paid.profile_id = idle.profile_id and idle.day between paid.starts and public.period_end(paid.starts) where idle.id = p_id) then
    raise exception 'PERIOD_PAID' using errcode = '22023';
  end if;
  update public.staff_idle set forgiven = coalesce(p_verdict = 'forgiven', false), charged = coalesce(p_verdict = 'charged', false) where id = p_id;
end;
$$;

-- Igual que antes, y el tiempo sin actividad se suma a lo que faltó.
create or replace function public.payroll_summary(p_profile uuid, p_starts date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  salary numeric := (select biweekly from public.staff_pay where profile_id = p_profile);
  full_day integer;
  totals record;
  idle integer;
  missed integer;
  owed integer;
  day_rate numeric;
  discount numeric;
begin
  select public.shift_minutes(extract(epoch from closes - opens) / 60, 0, lunch_minutes, 0) into full_day from public.attendance_settings;
  select coalesce(sum(missing) filter (where state <> 'not_hired'), 0)::integer as missing, coalesce(sum(missing) filter (where state = 'not_hired'), 0)::integer as before_hired,
    coalesce(sum(worked), 0) as worked, coalesce(sum(late), 0) as late, coalesce(sum(lunch_over), 0) as lunch_over, coalesce(sum(early), 0) as early, coalesce(sum(extra), 0)::integer as extra,
    count(*) filter (where state in ('absent', 'no_return')) as absences, count(*) filter (where state = 'no_exit') as no_exit,
    count(*) filter (where state not in ('absent', 'not_hired')) as there,
    coalesce(array_agg(day) filter (where state in ('present', 'working', 'lunch')), '{}') as counted,
    coalesce(jsonb_agg(to_jsonb(marked)), '[]'::jsonb) as days
  into totals from public.attendance_days(p_profile, p_starts, public.period_end(p_starts)) marked;
  select coalesce(sum(public.idle_minutes(quiet)), 0)::integer into idle from public.staff_idle quiet where quiet.profile_id = p_profile and quiet.day = any (totals.counted);
  missed := totals.missing + idle;
  owed := totals.before_hired + greatest(0, missed - totals.extra);
  day_rate := salary * 2 / 21.67;
  discount := case when totals.there = 0 then salary else least(salary, round(day_rate * owed / full_day, 2)) end;
  return jsonb_build_object(
    'salary', salary, 'monthly', salary * 2, 'day_rate', round(day_rate, 2), 'hour_rate', round(day_rate * 60 / full_day, 2),
    'missing', missed, 'idle', idle, 'worked', totals.worked, 'late', totals.late, 'lunch_over', totals.lunch_over, 'early', totals.early, 'extra', totals.extra,
    'covered', least(missed, totals.extra), 'owed', greatest(0, missed - totals.extra), 'extra_left', greatest(0, totals.extra - missed),
    'absences', totals.absences, 'no_exit', totals.no_exit, 'discount', discount, 'pay', salary - discount, 'days', totals.days
  );
end;
$$;

revoke all on function public.next_mark(uuid, date, timestamptz), public.store_closes(date), public.idle_minutes(public.staff_idle), public.signed_in_at(), public.staff_worked(uuid), public.note_staff_work() from public, anon, authenticated;
revoke all on function public.staff_idle_check(boolean), public.staff_idle_answer(uuid, text), public.staff_idle_sign(uuid, text, text), public.staff_idle_signature(uuid), public.staff_idle_list(), public.owner_judge_idle(uuid, text) from public, anon;
grant execute on function public.staff_idle_check(boolean), public.staff_idle_answer(uuid, text), public.staff_idle_sign(uuid, text, text), public.staff_idle_signature(uuid), public.staff_idle_list(), public.owner_judge_idle(uuid, text) to authenticated;

commit;
select 'LISTO: Winky pregunta cuando no hay actividad' as resultado;
