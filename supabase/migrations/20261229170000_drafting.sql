-- Llenar un producto o una compra también es trabajar, aunque todavía no se haya guardado: antes solo contaba guardar,
-- y a quien tardaba más de cinco minutos con las fotos, las tallas y los precios Winky le preguntaba y le cerraba la sesión.
-- Sin trucos: cuenta solo si lo que está llenando cambió, y hasta media hora sin guardar nada.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

create or replace function public.staff_drafting(p_mark text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  me constant uuid := (select auth.uid());
  saved timestamptz;
begin
  if me is null or not public.works_in_store(me) or length(coalesce(p_mark, '')) not between 8 and 64 then
    return false;
  end if;
  -- Lo último que guardó de verdad, o cuándo empezó su jornada.
  select greatest(
    (select max(at) from public.staff_work where profile_id = me and item not like 'borrador:%'),
    (select greatest(came_at, lunch_in_at) from public.staff_attendance where profile_id = me and day = public.store_day()),
    (select max(ended_at) from public.staff_errands where profile_id = me and day = public.store_day()),
    public.signed_in_at()) into saved;
  if saved is null or saved < now() - interval '30 minutes' then
    return false;
  end if;
  insert into public.staff_work (profile_id, item) values (me, 'borrador:' || p_mark) on conflict do nothing;
  if not found then
    return false;
  end if;
  perform public.staff_worked(me, true);
  return true;
end;
$$;
revoke all on function public.staff_drafting(text) from public, anon;
grant execute on function public.staff_drafting(text) to authenticated;

commit;
notify pgrst, 'reload schema';
select 'LISTO: llenar un producto cuenta como trabajo' as resultado;
