-- Al pausar a Winky porque alguien va a estar fuera de la computadora, se le cierra la sesión. Cuando vuelve a entrar con su contraseña, la pausa termina sola y Winky sigue.
-- Va después de 20261230160000_late_from_lunch.sql. Se puede repetir sin problema.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

create or replace function public.staff_idle_check(p_ask boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me constant uuid := (select auth.uid());
  errand public.staff_errands;
begin
  if me is not null and public.works_in_store(me) then
    if public.remote_minutes(me, public.store_day()) is not null then
      return public.remote_idle_check(me, p_ask);
    end if;
    errand := public.open_errand(me);
    if errand.id is not null then
      -- Esta sesión es de antes de la pausa: se cierra.
      if public.signed_in_at() <= errand.started_at then
        return jsonb_build_object('expired', true, 'errand', jsonb_build_object('note', errand.note, 'since', errand.started_at));
      end if;
      -- Ya volvió a entrar: termina la pausa y tiene otra vez sus cinco minutos completos.
      update public.staff_errands set ended_at = now(), ended_by = me where id = errand.id and ended_at is null;
      perform public.staff_worked(me, false);
    -- Entró en otro equipo: la sesión que dejó abierta antes de la pausa también se cierra.
    elsif exists (select 1 from public.staff_errands gone where gone.profile_id = me and gone.ended_by = me and gone.day = public.store_day() and gone.started_at >= public.signed_in_at()) then
      return jsonb_build_object('expired', true, 'errand', '{}'::jsonb);
    end if;
  end if;
  return public.store_idle_check(p_ask);
end;
$$;
revoke all on function public.staff_idle_check(boolean) from public, anon;
grant execute on function public.staff_idle_check(boolean) to authenticated;

commit;
notify pgrst, 'reload schema';
select 'LISTO: la pausa de Winky cierra la sesión y termina al volver a entrar' as resultado;
