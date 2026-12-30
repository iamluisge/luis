-- El administrador principal desactiva o vuelve a activar cada animación de Winky, para todos los teléfonos y computadoras.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

create table if not exists public.winky_off (
  arrival text primary key check (arrival ~ '^[a-z]{2,20}$'),
  off_at timestamptz not null default now()
);
alter table public.winky_off enable row level security;
revoke all on public.winky_off from public, anon, authenticated;

-- Las que están desactivadas. La lee la tienda, también sin cuenta.
create or replace function public.winky_off()
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(arrival order by arrival), '{}') from public.winky_off;
$$;

create or replace function public.set_winky_off(p_arrival text, p_off boolean)
returns text[]
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_owner();
  if p_off then
    insert into public.winky_off (arrival) values (p_arrival) on conflict do nothing;
  else
    delete from public.winky_off where arrival = p_arrival;
  end if;
  return public.winky_off();
end;
$$;

revoke all on function public.winky_off(), public.set_winky_off(text, boolean) from public, anon;
grant execute on function public.winky_off() to anon, authenticated;
grant execute on function public.set_winky_off(text, boolean) to authenticated;

commit;
notify pgrst, 'reload schema';
select 'LISTO: activar y desactivar animaciones de Winky' as resultado;
