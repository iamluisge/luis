-- Winkel: a los clientes que dejaron de comprar se les escribe a 25 por hora, uno cada 2 minutos y 24 segundos (60 ÷ 25 = 2.4 minutos).
-- Va después de 20261228150000_win_back.sql. Se puede repetir sin problema: no lo enciende ni borra la lista.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

create or replace function public.claim_win_back()
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  line public.win_back;
begin
  perform pg_advisory_xact_lock(hashtext('win_back'));
  -- Se quedó a medias: no se sabe si salió, y no se repite.
  update public.win_back set status = 'failed', done_at = now() where status = 'sending' and claimed_at < now() - interval '2 minutes';
  if not public.win_back_due() then return null; end if;
  -- Ya volvió a comprar o tiene un apartado en el sistema nuevo: no se le reclama.
  update public.win_back old set status = 'skipped', done_at = now()
  where old.status = 'waiting' and exists (
    select 1 from public.customers buyer join public.customer_orders placed on placed.customer_id = buyer.id
    where buyer.phone = old.phone and placed.status not in ('cancelled', 'voided', 'expired'));
  update public.win_back set status = 'sending', claimed_at = now()
  where id = (select id from public.win_back where status = 'waiting' order by last_bought desc, id limit 1) returning * into line;
  if line.id is null then
    update public.win_back_settings set is_on = false where id;
    return null;
  end if;
  -- La cuenta sigue desde la hora que le tocaba: así salen 25 por hora aunque se revise una vez por minuto.
  update public.win_back_settings set next_at = greatest(next_at, now() - interval '1 minute') + interval '144 seconds' where id;
  return jsonb_build_object('id', line.id, 'phone', line.phone, 'name', line.name, 'link', (select link from public.win_back_settings where id));
end;
$$;

notify pgrst, 'reload schema';
commit;
select 'LISTO: 25 clientes por hora, uno cada 2 minutos y 24 segundos' as resultado;
