-- «En vivo»: al tocar un cuadro, quiénes son.
begin;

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

revoke all on function public.live_list(text) from public, anon;
grant execute on function public.live_list(text) to authenticated;

commit;
notify pgrst, 'reload schema';
select 'LISTO: los cuadros de En vivo ya se pueden tocar' as resultado;
