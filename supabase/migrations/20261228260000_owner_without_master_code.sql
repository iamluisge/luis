-- Winkel: al administrador principal no se le pide el código máster. A los demás administradores y al personal, sí.
-- Va después de 20261226360000_master_code.sql. Se puede repetir sin problema: no cambia el código.
begin;

-- 'ok', 'wrong' o 'blocked'. No lanza un error con el código malo: desharía la anotación del intento.
create or replace function public.use_master_code(p_code text, p_action text, p_order uuid, p_detail text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  who public.profiles;
  worked boolean;
begin
  -- De uno en uno: varios intentos a la vez no se saltan el límite.
  select * into who from public.profiles where id = (select auth.uid()) for update;
  if who.is_owner then
    -- Queda anotado igual, para el historial del pedido.
    insert into public.master_code_uses (user_id, user_name, action, order_id, order_number, worked, detail)
    values (who.id, who.full_name, p_action, p_order, (select number from public.customer_orders where id = p_order), true, 'Sin código, por ser el administrador principal. ' || p_detail);
    return 'ok';
  end if;
  if (
    select count(*) from public.master_code_uses
    where user_id = who.id and not master_code_uses.worked and created_at > now() - interval '15 minutes'
  ) >= 5 then
    return 'blocked';
  end if;
  worked := exists (select 1 from public.master_code where code = trim(p_code));
  insert into public.master_code_uses (user_id, user_name, action, order_id, order_number, worked, detail)
  values (who.id, who.full_name, p_action, p_order, (select number from public.customer_orders where id = p_order), worked, case when worked then p_detail end);
  return case when worked then 'ok' else 'wrong' end;
end;
$$;
revoke all on function public.use_master_code(text, text, uuid, text) from public, anon, authenticated;

commit;
select 'LISTO: al administrador principal ya no se le pide el código máster' as resultado;
