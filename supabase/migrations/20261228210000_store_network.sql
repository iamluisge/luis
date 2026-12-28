-- La asistencia solo se marca con el Wi-Fi de la tienda, y cada empleado puede marcar desde su usuario.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

-- La dirección con la que el Wi-Fi de la tienda sale a internet. Los repetidores salen con la misma.
create table if not exists public.attendance_network (
  id boolean primary key default true check (id),
  address text not null check (length(address) between 3 and 60),
  set_at timestamptz not null default now()
);
alter table public.attendance_network enable row level security;
revoke all on public.attendance_network from public, anon, authenticated;

-- Las usa la página, que es quien ve desde dónde se conecta cada uno.
create or replace function public.store_network()
returns text
language sql
stable
security definer
set search_path = ''
as $$ select address from public.attendance_network; $$;

create or replace function public.save_store_network(p_owner uuid, p_address text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.profiles where id = p_owner and is_owner) then
    raise exception 'OWNER_REQUIRED' using errcode = '42501';
  end if;
  insert into public.attendance_network (address) values (p_address)
  on conflict (id) do update set address = excluded.address, set_at = now();
end;
$$;

-- Desde su usuario, cada quien marca solo lo suyo: el rostro tiene que ser el de esa cuenta.
create or replace function public.staff_punch_own(p_profile uuid, p_descriptor double precision[], p_photo text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  nearest uuid;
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
  select face.profile_id into nearest from public.staff_faces face
  where face.descriptor is not null and public.works_in_store(face.profile_id)
  order by public.face_distance(face.descriptor, p_descriptor) limit 1;
  if nearest is distinct from p_profile then
    raise exception 'FACE_OTHER' using errcode = '22023';
  end if;
  return public.staff_punch(p_descriptor, p_photo);
end;
$$;

revoke all on function public.store_network(), public.save_store_network(uuid, text), public.staff_punch_own(uuid, double precision[], text) from public, anon, authenticated;
grant execute on function public.store_network(), public.save_store_network(uuid, text), public.staff_punch_own(uuid, double precision[], text) to service_role;

commit;
select 'LISTO: asistencia solo con el Wi-Fi de la tienda' as resultado;
