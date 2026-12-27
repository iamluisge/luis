-- Los cambios se revisan al llegar a la tienda: si el artículo está intacto y sin usar,
-- se aprueba y el cambio sale con el próximo envío; si no califica, se le devuelve al cliente.
begin;

alter table public.order_returns drop constraint if exists order_returns_status_check;
alter table public.order_returns add constraint order_returns_status_check
  check (status in ('requested', 'collected', 'received', 'rejected', 'cancelled'));
alter table public.order_returns
  add column if not exists reject_reason text check (length(reject_reason) between 3 and 300),
  -- Algo le tiene que volver al cliente: el cambio aprobado o su artículo rechazado.
  add column if not exists to_send boolean not null default false,
  add column if not exists sent_at timestamptz,
  add column if not exists sent_by_name text;

create or replace function public.return_json(p_return uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', asked.id, 'number', asked.number, 'kind', asked.kind, 'status', asked.status, 'source', asked.source,
    'note', asked.note, 'created_at', asked.created_at, 'created_by_name', asked.created_by_name,
    'missed_at', asked.missed_at, 'collected_at', asked.collected_at, 'collected_by_name', asked.collected_by_name,
    'received_at', asked.received_at, 'restocked', asked.restocked,
    'reject_reason', asked.reject_reason, 'to_send', asked.to_send, 'sent_at', asked.sent_at,
    'invoice_number', bought.invoice_number, 'customer_id', asked.customer_id,
    'customer', concat_ws(' ', customer.first_name, customer.last_name), 'phone', customer.phone,
    'items', (
      select jsonb_agg(jsonb_build_object(
        'variant_id', item.variant_id, 'quantity', item.quantity, 'collected', item.collected,
        'product_name', line.product_name, 'option_name', line.option_name, 'unit_price', line.unit_price
      ) order by line.product_name, line.option_name)
      from public.order_return_items item
      join public.customer_order_items line on line.order_id = asked.order_id and line.variant_id = item.variant_id
      where item.return_id = asked.id
    )
  )
  from public.order_returns asked
  join public.customer_orders bought on bought.id = asked.order_id
  join public.customers customer on customer.id = asked.customer_id
  where asked.id = p_return;
$$;
revoke all on function public.return_json(uuid) from public, anon, authenticated;

-- La tienda revisó lo que llegó. "p_restock": está bueno para venderse otra vez.
create or replace function public.admin_review_return(p_return uuid, p_approved boolean, p_restock boolean, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin']);
  if p_approved is null or (not p_approved and length(trim(coalesce(p_reason, ''))) not between 3 and 300) then
    raise exception 'REASON_REQUIRED' using errcode = '22023';
  end if;
  if p_approved then
    perform public.admin_receive_return(p_return, p_restock);
    update public.order_returns set to_send = true where id = p_return and kind = 'change';
    return;
  end if;
  update public.order_returns
  set status = 'rejected', received_at = now(), restocked = false, to_send = true, reject_reason = trim(p_reason),
      received_by_name = (select full_name from public.profiles where id = (select auth.uid()))
  where id = p_return and status in ('requested', 'collected');
  if not found then
    raise exception 'WRONG_STATUS' using errcode = '22023';
  end if;
  update public.order_return_items set collected = quantity where return_id = p_return and collected is null;
end;
$$;
revoke all on function public.admin_review_return(uuid, boolean, boolean, text) from public, anon;
grant execute on function public.admin_review_return(uuid, boolean, boolean, text) to authenticated;

-- El cambio, o el artículo que no calificó, ya salió hacia el cliente.
create or replace function public.mark_return_sent(p_return uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin', 'seller']);
  update public.order_returns
  set sent_at = now(), sent_by_name = (select full_name from public.profiles where id = (select auth.uid()))
  where id = p_return and to_send and sent_at is null and status in ('received', 'rejected');
  if not found then
    raise exception 'WRONG_STATUS' using errcode = '22023';
  end if;
end;
$$;
revoke all on function public.mark_return_sent(uuid) from public, anon;
grant execute on function public.mark_return_sent(uuid) to authenticated;

-- En el pedido de un cliente sale lo que va a mandar y lo que la tienda le tiene que enviar.
create or replace function public.list_returns(p_customer uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin', 'seller']);
  return (
    select coalesce(jsonb_agg(public.return_json(recent.id) order by recent.number desc), '[]'::jsonb)
    from (
      select id, number from public.order_returns
      where case when p_customer is null then true
        else customer_id = p_customer and (status = 'requested' or (to_send and sent_at is null)) end
      order by status in ('requested', 'collected') or (to_send and sent_at is null) desc, number desc limit 200
    ) recent
  );
end;
$$;
revoke all on function public.list_returns(uuid) from public, anon;
grant execute on function public.list_returns(uuid) to authenticated;

commit;
notify pgrst, 'reload schema';
select 'LISTO: revisión de cambios' as resultado;
