-- Winkel: reimprimir las hojas de embalaje de un pedido ya empacado pide el código máster. Al administrador principal, no.
-- Va después de 20261228260000_owner_without_master_code.sql. Se puede repetir sin problema.
begin;

alter table public.master_code_uses drop constraint if exists master_code_uses_action_check;
alter table public.master_code_uses add constraint master_code_uses_action_check check (action in ('pack', 'shipping', 'reprint'));

-- Un código vale para los pedidos que se reimprimen juntos, esa sola vez. Queda anotado en cada uno.
create or replace function public.authorize_reprint(p_orders uuid[], p_code text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  wanted uuid;
  result text;
begin
  perform public.require_order_staff(array['admin', 'packer']);
  if coalesce(cardinality(p_orders), 0) not between 1 and 500 or exists (
    select 1 from unnest(p_orders) asked where not exists (select 1 from public.customer_orders where id = asked and status in ('packed', 'shipped'))
  ) then
    raise exception 'WRONG_STATUS' using errcode = '22023';
  end if;
  foreach wanted in array p_orders loop
    result := public.use_master_code(p_code, 'reprint', wanted, 'Reimprimir hojas de embalaje');
    if result <> 'ok' then
      return result;
    end if;
  end loop;
  return 'ok';
end;
$$;
revoke all on function public.authorize_reprint(uuid[], text) from public, anon;
grant execute on function public.authorize_reprint(uuid[], text) to authenticated;

commit;
select 'LISTO: reimprimir las hojas de embalaje ya pide el código máster' as resultado;
