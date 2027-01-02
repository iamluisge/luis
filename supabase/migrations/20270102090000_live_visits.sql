-- «En vivo»: quién está en la página ahora, cuántos se registran y quién está haciendo un apartado.
begin;

-- Una fila por navegador. Solo la parte de la página en la que está, nunca qué producto mira.
create table if not exists public.web_visits (
  visitor uuid primary key,
  profile_id uuid references public.profiles(id) on delete set null,
  doing text not null check (doing in ('home', 'shop', 'search', 'product', 'favorites', 'cart', 'account', 'register')),
  device text not null check (device in ('phone', 'computer', 'app')),
  started_at timestamptz not null default now(),
  seen_at timestamptz not null default now()
);
create index if not exists web_visits_seen_idx on public.web_visits (seen_at);
create index if not exists web_visits_started_idx on public.web_visits (started_at);
alter table public.web_visits enable row level security;
revoke all on public.web_visits from public, anon, authenticated;

create or replace function public.web_here(p_visitor uuid, p_doing text, p_device text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
begin
  if p_visitor is null then return; end if;
  if me is not null and not exists (select 1 from public.profiles where id = me and role = 'customer') then
    -- El personal no cuenta como visita, ni la que hizo antes de entrar en ese navegador.
    delete from public.web_visits where visitor = p_visitor;
    return;
  end if;
  -- Nadie puede llenar la tabla con visitas inventadas.
  if not exists (select 1 from public.web_visits where visitor = p_visitor)
    and (select count(*) from public.web_visits where started_at > now() - interval '1 minute') >= 600 then
    return;
  end if;
  insert into public.web_visits as visit (visitor, profile_id, doing, device)
  values (p_visitor, me, p_doing, p_device)
  on conflict (visitor) do update set
    profile_id = excluded.profile_id, doing = excluded.doing, device = excluded.device,
    -- Si estuvo 3 minutos fuera, es que volvió a entrar.
    started_at = case when visit.seen_at < now() - interval '3 minutes' then now() else visit.started_at end,
    seen_at = now();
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

revoke all on function public.web_here(uuid, text, text), public.live_now() from public, anon;
grant execute on function public.web_here(uuid, text, text) to anon, authenticated;
grant execute on function public.live_now() to authenticated;

select cron.schedule('winkel-visitas', '15 8 * * *', $$delete from public.web_visits where seen_at < now() - interval '2 days'$$);

commit;
notify pgrst, 'reload schema';
select 'LISTO: pantalla En vivo' as resultado;
