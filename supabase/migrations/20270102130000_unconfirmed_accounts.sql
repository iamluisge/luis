-- «En vivo»: quiénes crearon su cuenta y no han confirmado el correo, y el mensaje de WhatsApp para recordárselo.
-- Va después de 20270102100000_live_lists.sql. Se puede repetir sin problema.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

-- A la hora se borraban todas. Quien ya confirmó su WhatsApp tiene 7 días para terminar; los demás siguen con una hora.
select cron.schedule('winkel-delete-expired-unverified-customers', '* * * * *', $job$
  delete from auth.users login where login.email_confirmed_at is null and login.invited_at is null and login.created_at < now() - interval '1 hour'
    and (login.created_at < now() - interval '7 days'
      or not exists (select 1 from public.profiles person where person.id = login.id and person.phone_verified_at is not null));
$job$);

-- Con más tiempo, una cuenta a medias no puede impedir que su dueño se registre otra vez con el correo correcto.
create or replace function public.free_phone(p_phone text, p_account uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.profiles set phone = null
  where phone_normalized = p_phone and id is distinct from p_account and role = 'customer'
    and (phone_verified_at is null or exists (select 1 from auth.users login where login.id = profiles.id and login.email_confirmed_at is null))
    and not exists (select 1 from public.customers where customers.profile_id = profiles.id);
$$;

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
    or exists (select 1 from public.profiles where phone_normalized = wanted and id is distinct from account.id and (role <> 'customer' or phone_verified_at is not null)
      and not (role = 'customer' and exists (select 1 from auth.users login where login.id = profiles.id and login.email_confirmed_at is null))) then
    return jsonb_build_object('state', 'phone_taken');
  end if;
  if account.id is not null then
    return jsonb_build_object('state', 'pending', 'id', account.id, 'same_phone', account.phone_normalized is not distinct from wanted);
  end if;
  return jsonb_build_object('state', 'new');
end;
$$;

alter table public.whatsapp_queue add column if not exists profile_id uuid references public.profiles (id) on delete cascade;
create index if not exists whatsapp_queue_profile on public.whatsapp_queue (profile_id, id desc) where profile_id is not null;
alter table public.whatsapp_queue drop constraint if exists whatsapp_queue_kind_check;
alter table public.whatsapp_queue add constraint whatsapp_queue_kind_check check (kind in ('due', 'route', 'inactive', 'price', 'location', 'cancelled', 'reactivated', 'stock', 'strike', 'unconfirmed'));

-- Si confirma mientras espera su turno, ya no se le manda.
create or replace function public.create_customer_for_verified_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.email_confirmed_at is not null then
    perform public.open_customer(new.id);
    update public.whatsapp_queue set status = 'cancelled', done_at = now() where profile_id = new.id and kind = 'unconfirmed' and status = 'waiting';
  end if;
  return new;
end;
$$;

-- Solo a quien confirmó su WhatsApp y le falta el correo, y una vez al día. Devuelve cuántos entraron en la fila.
create or replace function public.queue_unconfirmed(p_rows jsonb, p_by uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  added integer;
begin
  perform pg_advisory_xact_lock(hashtext('queue_unconfirmed'));
  insert into public.whatsapp_queue (kind, profile_id, phone, name, body, queued_by)
  select 'unconfirmed', person.id, person.phone_normalized, person.full_name, line.body, p_by
  from jsonb_to_recordset(p_rows) as line (id uuid, body text)
  join public.profiles person on person.id = line.id
  join auth.users login on login.id = person.id
  where person.role = 'customer' and person.phone_normalized is not null and person.phone_verified_at is not null and login.email_confirmed_at is null
    and not exists (select 1 from public.whatsapp_queue sent where sent.profile_id = person.id and sent.kind = 'unconfirmed'
      and sent.status in ('waiting', 'sending', 'sent') and sent.created_at > now() - interval '24 hours');
  get diagnostics added = row_count;
  return added;
end;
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
      select profile.created_at, login.email_confirmed_at is null as pending
      from public.profiles profile join auth.users login on login.id = profile.id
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
      'pending', (select count(*) from accounts where pending),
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
        login.email, profile.created_at as at, profile.phone_verified_at is not null as verified,
        told.status as told, coalesce(told.done_at, told.created_at) as told_at
      from public.profiles profile
      join auth.users login on login.id = profile.id
      left join lateral (
        select line.status, line.done_at, line.created_at from public.whatsapp_queue line
        where line.profile_id = profile.id and line.kind = 'unconfirmed' and line.status <> 'cancelled' order by line.id desc limit 1
      ) told on true
      where profile.role = 'customer' and login.email_confirmed_at is null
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

revoke all on function public.free_phone(text, uuid), public.start_sign_up(text, text, text), public.create_customer_for_verified_user(), public.queue_unconfirmed(jsonb, uuid) from public, anon, authenticated;
grant execute on function public.start_sign_up(text, text, text), public.queue_unconfirmed(jsonb, uuid) to service_role;
revoke all on function public.live_now(), public.live_list(text) from public, anon;
grant execute on function public.live_now(), public.live_list(text) to authenticated;

commit;
notify pgrst, 'reload schema';
select 'LISTO: ya puedes avisarles a los que no han confirmado el correo' as resultado;
