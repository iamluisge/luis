-- Publicación en muchos grupos, por tandas de 5: primero sale todo, con su cierre, en los primeros 5; después en los otros 5, y así hasta el último.
-- Si un grupo falla, los demás de su tanda terminan y la publicación sigue con la próxima tanda.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

-- El turno de cada tanda. Salen en orden, de menor a mayor.
alter table public.group_posts add column if not exists turn bigint not null default 0;
create index if not exists group_posts_open_lane on public.group_posts (ticket, id) where status in ('waiting', 'failed');
create index if not exists group_posts_open_product on public.group_posts (ticket, product_id) where status in ('waiting', 'failed');

-- Los grupos llegan en el orden en que se publica.
create or replace function public.queue_group_posts_waves(p_groups jsonb, p_by uuid, p_rows jsonb)
returns integer language plpgsql security definer set search_path = ''
as $$
declare
  added integer;
  last_turn bigint;
begin
  if jsonb_array_length(p_groups) not between 1 and 40 then raise exception 'TOO_MANY_GROUPS' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtext('group_posts'));
  select coalesce(max(turn), 0) into last_turn from public.group_posts where status in ('waiting', 'failed');
  -- El mismo producto no se pone dos veces en la fila de un grupo.
  insert into public.group_posts (product_id, name, ticket, group_name, photos, body, queued_by, turn)
  select (line.item ->> 'product')::uuid, line.item ->> 'name', (place.item ->> 'ticket')::uuid, place.item ->> 'name', array(select jsonb_array_elements_text(line.item -> 'photos')), line.item ->> 'body', p_by, last_turn + 1 + (place.spot - 1) / 5
  from jsonb_array_elements(p_rows) with ordinality as line (item, spot)
  cross join jsonb_array_elements(p_groups) with ordinality as place (item, spot)
  where not exists (select 1 from public.group_posts open where open.status in ('waiting', 'failed') and open.ticket = (place.item ->> 'ticket')::uuid and open.product_id = (line.item ->> 'product')::uuid)
  order by (place.spot - 1) / 5, line.spot, place.spot;
  get diagnostics added = row_count;
  return added;
end;
$$;
revoke all on function public.queue_group_posts_waves(jsonb, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.queue_group_posts_waves(jsonb, uuid, jsonb) to service_role;

-- Lo próximo que toca, solo en los grupos de la tanda que va saliendo. En un mismo grupo nada se adelanta: mientras algo esté saliendo o el anterior haya fallado, ese grupo espera.
create or replace function public.claim_group_step()
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  post public.group_posts;
  current_turn bigint;
begin
  perform pg_advisory_xact_lock(hashtext('group_posts'));
  -- Se quedó a medias: no se sabe si salió, y no se repite solo.
  update public.group_posts set status = 'failed', problem = 'unknown', claimed_at = null where status = 'waiting' and claimed_at < now() - interval '2 minutes';
  select min(first.turn) into current_turn from (
    select distinct on (ticket) turn, status from public.group_posts where status in ('waiting', 'failed') order by ticket, id
  ) first where first.status = 'waiting';
  if current_turn is null then return jsonb_build_object('state', 'empty'); end if;
  select first.* into post from (
    select distinct on (ticket) * from public.group_posts where status in ('waiting', 'failed') order by ticket, id
  ) first
  left join public.group_posts_lanes lane on lane.ticket = first.ticket
  where first.status = 'waiting' and first.turn = current_turn and first.claimed_at is null and coalesce(lane.next_at, '-infinity') <= now()
  order by lane.next_at nulls first, first.id limit 1;
  if post.id is null then return jsonb_build_object('state', 'busy'); end if;
  update public.group_posts set claimed_at = now(), attempts = attempts + 1 where id = post.id;
  return jsonb_build_object('state', 'send', 'id', post.id, 'ticket', post.ticket, 'photo', post.photos[post.step + 1], 'photos', to_jsonb(post.photos[post.step + 1 : post.step + 5]), 'body', post.body, 'after', post.last_message);
end;
$$;

-- Cómo va: una línea por grupo, para que no pese aunque haya miles de mensajes en la fila.
create or replace function public.group_posts_progress()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin']);
  return jsonb_build_object(
    'lanes', (select coalesce(jsonb_agg(jsonb_build_object('ticket', first.ticket, 'group', first.group_name, 'turn', first.turn, 'name', first.name, 'status', first.status, 'step', first.step, 'photos', cardinality(first.photos), 'problem', first.problem, 'left', counted.total) order by first.turn, first.id), '[]')
      from (select distinct on (ticket) * from public.group_posts where status in ('waiting', 'failed') order by ticket, id) first
      join (select ticket, count(*) as total from public.group_posts where status in ('waiting', 'failed') group by ticket) counted on counted.ticket = first.ticket),
    'closing', exists (select 1 from public.group_posts where status in ('waiting', 'failed') and product_id is null and name like 'Mensaje de cierre %'),
    'sent', (select count(distinct coalesce(product_id::text, id::text)) from public.group_posts where status = 'sent' and done_at > now() - interval '12 hours' and name not like 'Mensaje de cierre %'),
    'posted', (select coalesce(jsonb_object_agg(product_id, last), '{}') from (
      select product_id, max(done_at) as last from public.group_posts where status = 'sent' and product_id is not null group by product_id) latest));
end;
$$;
revoke all on function public.group_posts_progress() from public, anon;
grant execute on function public.group_posts_progress() to authenticated;

commit;
notify pgrst, 'reload schema';
select 'LISTO: publicación por tandas de 5 grupos' as resultado;
