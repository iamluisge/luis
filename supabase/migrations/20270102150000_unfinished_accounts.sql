-- «Registro sin terminar»: a quién le falta confirmar el correo o el WhatsApp, desde los 5 minutos de registrarse.
-- El recordatorio sale por lo que ya confirmó: por WhatsApp si le falta el correo, y por correo si le falta el WhatsApp.
-- Va después de 20270102140000_unconfirmed_every_five_seconds.sql. Se puede repetir sin problema.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

-- Cuándo se le recordó por correo que falta su WhatsApp.
create table if not exists public.email_reminders (
  profile_id uuid primary key references public.profiles (id) on delete cascade,
  sent_at timestamptz not null default now()
);
alter table public.email_reminders enable row level security;
revoke all on public.email_reminders from public, anon, authenticated;
grant select, delete on public.email_reminders to service_role;

-- De los elegidos, a cuáles se les manda el correo: uno al día por persona.
create or replace function public.take_email_reminders(p_accounts uuid[])
returns uuid[]
language sql
security definer
set search_path = ''
as $$
  with taken as (
    insert into public.email_reminders as reminder (profile_id)
    select person.id from public.profiles person join auth.users login on login.id = person.id
    where person.id = any (p_accounts) and person.role = 'customer' and login.email_confirmed_at is not null and person.phone_verified_at is null
      and not exists (select 1 from public.customers buyer where buyer.profile_id = person.id)
    on conflict (profile_id) do update set sent_at = now() where reminder.sent_at <= now() - interval '24 hours'
    returning profile_id
  )
  select coalesce(array_agg(profile_id), '{}') from taken;
$$;

create or replace function public.live_now()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  day_start timestamptz := public.store_day()::timestamp at time zone 'America/Santo_Domingo';
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  return (
    with here as (
      -- Un cliente con la página abierta en dos equipos es una sola persona.
      select distinct on (coalesce(profile_id, visitor)) *
      from public.web_visits where seen_at > now() - interval '75 seconds'
      order by coalesce(profile_id, visitor), seen_at desc
    ), people as (
      select here.*, buyer.id as customer_id, buyer.code,
        coalesce(nullif(trim(concat_ws(' ', buyer.first_name, buyer.last_name)), ''), profile.full_name) as name,
        cart.units, cart.total
      from here
      left join public.profiles profile on profile.id = here.profile_id
      left join public.customers buyer on buyer.profile_id = here.profile_id
      left join lateral (
        select sum(item.quantity)::int as units, sum(item.quantity * item.unit_price) as total
        from public.customer_orders held join public.customer_order_items item on item.order_id = held.id
        where held.customer_id = buyer.id and held.status = 'reserved'
      ) cart on true
    ), held as (
      select held.id, held.source, held.created_at,
        (select sum(item.quantity * item.unit_price) from public.customer_order_items item where item.order_id = held.id) as total
      from public.customer_orders held where held.status = 'reserved'
    ), accounts as (
      select profile.created_at, login.email_confirmed_at is null as pending,
        login.email_confirmed_at is null or profile.phone_verified_at is null and buyer.id is null as unfinished
      from public.profiles profile join auth.users login on login.id = profile.id
      left join public.customers buyer on buyer.profile_id = profile.id
      where profile.role = 'customer'
    ), events as (
      (select case when profile_id is null then 'guest' else 'enter' end as kind, started_at as at, name, null::bigint as number, null::numeric as total
        from (
          select visit.profile_id, visit.started_at,
            coalesce(nullif(trim(concat_ws(' ', buyer.first_name, buyer.last_name)), ''), profile.full_name) as name
          from public.web_visits visit
          left join public.profiles profile on profile.id = visit.profile_id
          left join public.customers buyer on buyer.profile_id = visit.profile_id
        ) entry order by started_at desc limit 30)
      union all
      (select 'register', created_at, full_name, null, null from public.profiles where role = 'customer' order by created_at desc limit 30)
      union all
      (select case when orders.source = 'web' then 'web_cart' else 'store_cart' end, orders.created_at, concat_ws(' ', buyer.first_name, buyer.last_name), orders.number, null
        from public.customer_orders orders join public.customers buyer on buyer.id = orders.customer_id
        order by orders.created_at desc limit 30)
      union all
      (select 'confirmed', orders.confirmed_at, concat_ws(' ', buyer.first_name, buyer.last_name), orders.number, orders.total
        from public.customer_orders orders join public.customers buyer on buyer.id = orders.customer_id
        where orders.confirmed_at is not null order by orders.confirmed_at desc limit 30)
    )
    select jsonb_build_object(
      'at', now(),
      'people', (select coalesce(jsonb_agg(jsonb_build_object(
          'id', md5(visitor::text), 'name', name, 'customer', customer_id, 'code', code, 'doing', doing, 'device', device,
          'since', started_at, 'units', units, 'total', total
        ) order by profile_id is null, started_at desc), '[]'::jsonb)
        from (select * from people order by profile_id is null, started_at desc limit 200) shown),
      'online', (select count(*) from here),
      'customers', (select count(*) from here where profile_id is not null),
      'visitors_today', (select count(distinct coalesce(profile_id, visitor)) from public.web_visits where seen_at >= day_start),
      'registered_today', (select count(*) from accounts where created_at >= day_start),
      'pending_today', (select count(*) from accounts where created_at >= day_start and pending),
      'pending', (select count(*) from accounts where unfinished and created_at <= now() - interval '5 minutes'),
      'registered_week', (select count(*) from accounts where created_at >= day_start - interval '6 days'),
      'registered', (select count(*) from accounts),
      'making', (select count(*) from people where units > 0),
      'held_web', (select count(*) from held where source = 'web'),
      'held_store', (select count(*) from held where source is distinct from 'web'),
      'held_total', (select coalesce(sum(total), 0) from held),
      'held_today', (select count(*) from public.customer_orders where created_at >= day_start),
      'confirmed_today', (select count(*) from public.customer_orders where confirmed_at >= day_start and status <> 'cancelled'),
      'confirmed_total', (select coalesce(sum(total), 0) from public.customer_orders where confirmed_at >= day_start and status <> 'cancelled'),
      'staff', (select coalesce(jsonb_agg(profile.full_name order by profile.full_name), '[]'::jsonb)
        from public.staff_online online join public.profiles profile on profile.id = online.profile_id
        where online.seen_at > now() - interval '150 seconds'),
      'events', (select coalesce(jsonb_agg(to_jsonb(latest) order by latest.at desc), '[]'::jsonb) from (select * from events order by at desc limit 30) latest)
    )
  );
end;
$$;

create or replace function public.live_list(p_what text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  day_start timestamptz := public.store_day()::timestamp at time zone 'America/Santo_Domingo';
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;

  if p_what in ('registered_today', 'registered') then
    return (select coalesce(jsonb_agg(to_jsonb(person) order by person.at desc), '[]'::jsonb) from (
      select profile.id, coalesce(nullif(trim(concat_ws(' ', buyer.first_name, buyer.last_name)), ''), profile.full_name) as name,
        buyer.id as customer, buyer.code, coalesce(buyer.phone, profile.phone) as phone,
        profile.created_at as at, login.email_confirmed_at is null as pending
      from public.profiles profile
      join auth.users login on login.id = profile.id
      left join public.customers buyer on buyer.profile_id = profile.id
      where profile.role = 'customer' and (p_what = 'registered' or profile.created_at >= day_start)
      order by profile.created_at desc limit 300
    ) person);
  end if;

  if p_what = 'unconfirmed' then
    return (select coalesce(jsonb_agg(to_jsonb(person) order by person.at desc), '[]'::jsonb) from (
      select profile.id, profile.full_name as name, null::uuid as customer, null::text as code, profile.phone_normalized as phone,
        login.email, profile.created_at as at, profile.phone_verified_at is not null as verified, login.email_confirmed_at is not null as email_ok,
        case when login.email_confirmed_at is null then told.status when mailed.sent_at is not null then 'sent' end as told,
        case when login.email_confirmed_at is null then coalesce(told.done_at, told.created_at) else mailed.sent_at end as told_at
      from public.profiles profile
      join auth.users login on login.id = profile.id
      left join public.email_reminders mailed on mailed.profile_id = profile.id
      left join lateral (
        select line.status, line.done_at, line.created_at from public.whatsapp_queue line
        where line.profile_id = profile.id and line.kind = 'unconfirmed' and line.status <> 'cancelled' order by line.id desc limit 1
      ) told on true
      where profile.role = 'customer' and profile.created_at <= now() - interval '5 minutes'
        and (login.email_confirmed_at is null
          or profile.phone_verified_at is null and not exists (select 1 from public.customers buyer where buyer.profile_id = profile.id))
      order by profile.created_at desc limit 300
    ) person);
  end if;

  if p_what = 'visitors_today' then
    return (select coalesce(jsonb_agg(to_jsonb(person) order by person.name is null, person.at desc), '[]'::jsonb) from (
      select md5(visit.visitor::text) as id, coalesce(nullif(trim(concat_ws(' ', buyer.first_name, buyer.last_name)), ''), profile.full_name) as name,
        buyer.id as customer, buyer.code, buyer.phone, visit.seen_at as at, visit.doing, visit.device
      from (
        select distinct on (coalesce(profile_id, visitor)) * from public.web_visits
        where seen_at >= day_start order by coalesce(profile_id, visitor), seen_at desc
      ) visit
      left join public.profiles profile on profile.id = visit.profile_id
      left join public.customers buyer on buyer.profile_id = visit.profile_id
      order by visit.profile_id is null, visit.seen_at desc limit 300
    ) person);
  end if;

  if p_what in ('making', 'held', 'started_today', 'confirmed_today') then
    return (select coalesce(jsonb_agg(to_jsonb(person) order by person.at desc), '[]'::jsonb) from (
      select orders.id, concat_ws(' ', buyer.first_name, buyer.last_name) as name,
        buyer.id as customer, buyer.code, buyer.phone,
        case when p_what = 'confirmed_today' then orders.confirmed_at else orders.created_at end as at,
        orders.number, orders.status, orders.source, orders.seller_name as seller, goods.units, goods.items,
        -- Un apartado todavía no tiene su total con envío y descuentos: es lo que suma la mercancía.
        case when orders.status = 'reserved' then goods.total else coalesce(orders.total, goods.total) end as total
      from public.customer_orders orders
      join public.customers buyer on buyer.id = orders.customer_id
      left join lateral (
        select sum(item.quantity)::int as units, sum(item.quantity * item.unit_price) as total,
          jsonb_agg(concat_ws(' · ', nullif(item.product_name, ''), nullif(item.option_name, '')) || ' × ' || item.quantity order by item.product_name, item.option_name) as items
        from public.customer_order_items item where item.order_id = orders.id
      ) goods on true
      where case p_what
        when 'held' then orders.status = 'reserved'
        when 'started_today' then orders.created_at >= day_start
        when 'confirmed_today' then orders.confirmed_at >= day_start and orders.status <> 'cancelled'
        else orders.status = 'reserved' and goods.units > 0 and exists (
          select 1 from public.web_visits visit where visit.profile_id = buyer.profile_id and visit.seen_at > now() - interval '75 seconds')
      end
      order by 6 desc limit 300
    ) person);
  end if;

  raise exception 'UNKNOWN_LIST' using errcode = '22023';
end;
$$;

revoke all on function public.take_email_reminders(uuid[]) from public, anon, authenticated;
grant execute on function public.take_email_reminders(uuid[]) to service_role;
revoke all on function public.live_now(), public.live_list(text) from public, anon;
grant execute on function public.live_now(), public.live_list(text) to authenticated;

commit;
notify pgrst, 'reload schema';
select 'LISTO: ya puedes avisarles por WhatsApp o por correo a los que no terminaron' as resultado;
