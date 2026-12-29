-- Marcar desde su propia cuenta: ya se sabe quién es, y solo hay que comprobar que el rostro es el suyo.
-- Antes se le exigía además no parecerse a nadie más del equipo, y a quien se parecía un poco a otra persona no lo dejaba nunca.
begin;

-- Anota la marca que toca, cuando ya se sabe de quién es.
create or replace function public.record_punch(p_profile uuid, p_apart double precision, p_photo text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  person_name text;
  mark public.staff_attendance;
  kind text;
  moment timestamptz := now();
  closing timestamptz;
  has_lunch boolean;
  over integer := 0;
begin
  select full_name into person_name from public.profiles where id = p_profile;
  insert into public.staff_attendance (profile_id, day) values (p_profile, public.store_day()) on conflict do nothing;
  select * into mark from public.staff_attendance where profile_id = p_profile and day = public.store_day() for update;
  if mark.punches <> '[]'::jsonb and (mark.punches -> -1 ->> 'at')::timestamptz > moment - interval '2 minutes' then
    raise exception 'TOO_SOON' using errcode = '22023';
  end if;
  if mark.left_at is not null then
    raise exception 'DAY_DONE' using errcode = '22023';
  end if;
  select (mark.day + coalesce(special.closes, config.closes)) at time zone 'America/Santo_Domingo' - make_interval(mins => config.grace_minutes),
    coalesce(special.closes, config.closes) - config.opens > interval '5 hours'
  into closing, has_lunch
  from public.attendance_settings config left join public.closed_days special on special.day = mark.day;
  -- Llegada, salida a almorzar, regreso y salida. A la hora de cerrar, lo que marque es la salida.
  kind := case
    when mark.came_at is null then 'came'
    when moment >= closing or (mark.lunch_out_at is null and not has_lunch) or mark.lunch_in_at is not null then 'left'
    when mark.lunch_out_at is null then 'lunch_out'
    else 'lunch_in'
  end;
  if kind = 'lunch_in' then
    select greatest(0, floor(extract(epoch from moment - mark.lunch_out_at) / 60) - lunch_minutes) into over from public.attendance_settings;
  end if;
  update public.staff_attendance set
    came_at = case when kind = 'came' then moment else came_at end,
    lunch_out_at = case when kind = 'lunch_out' then moment else lunch_out_at end,
    lunch_in_at = case when kind = 'lunch_in' then moment else lunch_in_at end,
    left_at = case when kind = 'left' then moment end,
    came_photo = case when kind = 'came' then p_photo else came_photo end,
    lunch_out_photo = case when kind = 'lunch_out' then p_photo else lunch_out_photo end,
    lunch_in_photo = case when kind = 'lunch_in' then p_photo else lunch_in_photo end,
    left_photo = case when kind = 'left' then p_photo else left_photo end,
    punches = punches || jsonb_build_object('kind', kind, 'at', moment, 'apart', round(p_apart::numeric, 3))
  where profile_id = p_profile and day = mark.day;
  -- Las fotos solo hacen falta mientras se paga la quincena.
  update public.staff_attendance set came_photo = null, lunch_out_photo = null, lunch_in_photo = null, left_photo = null
  where day < public.store_day() - 60 and coalesce(came_photo, lunch_out_photo, lunch_in_photo, left_photo) is not null;
  return jsonb_build_object('name', person_name, 'kind', kind, 'at', moment, 'over', over);
end;
$$;

-- En el dispositivo de todos no se sabe quién es: tiene que ser claramente una sola persona.
create or replace function public.staff_punch(p_descriptor double precision[], p_photo text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  found_id uuid;
  apart double precision;
  next_apart double precision;
begin
  if array_length(p_descriptor, 1) is distinct from 128 then
    raise exception 'FACE_UNKNOWN' using errcode = '22023';
  end if;
  select near.profile_id, near.apart, near.next_apart into found_id, apart, next_apart
  from (
    select face.profile_id, public.face_distance(face.descriptor, p_descriptor) as apart,
      lead(public.face_distance(face.descriptor, p_descriptor)) over (order by public.face_distance(face.descriptor, p_descriptor)) as next_apart
    from public.staff_faces face
    where face.descriptor is not null and public.works_in_store(face.profile_id)
  ) near order by near.apart limit 1;
  if apart is null or apart > 0.5 or next_apart - apart < 0.05 then
    raise exception 'FACE_UNKNOWN' using errcode = '22023', detail = concat_ws(' / ', round(apart::numeric, 2), round(next_apart::numeric, 2));
  end if;
  return public.record_punch(found_id, apart, p_photo);
end;
$$;

-- Desde su usuario: su rostro tiene que ser el más parecido de todos, con el margen de la cámara de cada teléfono.
create or replace function public.staff_punch_own(p_profile uuid, p_descriptor double precision[], p_photo text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  mine double precision;
  other double precision;
begin
  if not public.works_in_store(p_profile) then
    raise exception 'NOT_STAFF' using errcode = '42501';
  end if;
  if not exists (select 1 from public.staff_faces where profile_id = p_profile and descriptor is not null) then
    raise exception 'NO_FACE' using errcode = '22023';
  end if;
  if array_length(p_descriptor, 1) is distinct from 128 then
    raise exception 'FACE_UNKNOWN' using errcode = '22023';
  end if;
  select min(apart) filter (where profile_id = p_profile), min(apart) filter (where profile_id <> p_profile) into mine, other
  from (
    select face.profile_id, public.face_distance(face.descriptor, p_descriptor) as apart
    from public.staff_faces face
    where face.descriptor is not null and public.works_in_store(face.profile_id)
  ) near;
  if other < mine then
    raise exception 'FACE_OTHER' using errcode = '22023', detail = concat_ws(' / ', round(mine::numeric, 2), round(other::numeric, 2));
  end if;
  if mine is null or mine > 0.55 then
    raise exception 'FACE_FAR' using errcode = '22023', detail = concat_ws(' / ', round(mine::numeric, 2), round(other::numeric, 2));
  end if;
  return public.record_punch(p_profile, mine, p_photo);
end;
$$;

revoke all on function public.record_punch(uuid, double precision, text), public.staff_punch(double precision[], text), public.staff_punch_own(uuid, double precision[], text) from public, anon, authenticated, service_role;
grant execute on function public.staff_punch(double precision[], text), public.staff_punch_own(uuid, double precision[], text) to service_role;

commit;
select 'LISTO: cada quien marca con su propio rostro' as resultado;
