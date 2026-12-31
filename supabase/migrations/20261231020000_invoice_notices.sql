-- La factura le llega al cliente al facturarse o entregarse su pedido: por WhatsApp y, si lo hizo en la página, también por correo.
-- Se puede repetir sin problema. No manda las facturas de antes, solo las nuevas.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

alter table public.order_notices drop constraint if exists order_notices_kind_check;
alter table public.order_notices add constraint order_notices_kind_check check (kind in ('confirmed', 'changed', 'invoiced'));

create or replace function public.notice_of_invoice()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  ping uuid;
begin
  if new.invoice_number is null or tg_op = 'UPDATE' and old.invoice_number is not null then return null; end if;
  -- Si quedaba un aviso de la pre-factura sin salir, sale la factura en su lugar: ya trae todo.
  update public.order_notices set kind = 'invoiced', created_at = now(), attempts = 0, send_after = now() where order_id = new.id and claimed_at is null;
  if not found then
    insert into public.order_notices (order_id, kind) values (new.id, 'invoiced');
  end if;
  -- Avisa a la página para que salga enseguida; una sola vez aunque se facturen varios juntos. Si no se puede, sale en unos minutos.
  if coalesce(current_setting('winkel.invoice_ping', true), '') <> pg_catalog.txid_current()::text then
    perform set_config('winkel.invoice_ping', pg_catalog.txid_current()::text, true);
    insert into public.notice_pings default values returning id into ping;
    perform net.http_post(url := 'https://www.winkel.com.do/api/order-notices', body := '{}'::jsonb,
      headers := jsonb_build_object('Content-Type', 'application/json', 'X-Winkel-Ping', ping), timeout_milliseconds := 55000);
  end if;
  return null;
exception when others then
  -- Un pedido se factura aunque falle el aviso.
  raise warning 'notice_of_invoice: %', sqlerrm;
  return null;
end;
$$;
revoke all on function public.notice_of_invoice() from public, anon, authenticated;
drop trigger if exists notice_of_invoice on public.customer_orders;
create trigger notice_of_invoice after insert or update on public.customer_orders for each row
  when (new.invoice_number is not null) execute function public.notice_of_invoice();

-- Las facturas se piden aparte: la página de antes no sabe escribirlas.
create or replace function public.claim_order_notices()
returns table (id uuid, order_id uuid, kind text, whatsapp_at timestamptz, email_at timestamptz)
language sql security definer set search_path = ''
as $$
  update public.order_notices notice
  set claimed_at = now(), attempts = notice.attempts + 1
  where notice.id in (
    select waiting.id from public.order_notices waiting
    where waiting.done_at is null and waiting.kind <> 'invoiced' and waiting.attempts < 5 and waiting.created_at > now() - interval '1 day' and waiting.send_after <= now()
      and (waiting.claimed_at is null or waiting.claimed_at < now() - interval '5 minutes')
    order by waiting.created_at limit 20 for update skip locked
  )
  returning notice.id, notice.order_id, notice.kind, notice.whatsapp_at, notice.email_at;
$$;
create or replace function public.claim_invoice_notices()
returns table (id uuid, order_id uuid, kind text, whatsapp_at timestamptz, email_at timestamptz)
language sql security definer set search_path = ''
as $$
  update public.order_notices notice
  set claimed_at = now(), attempts = notice.attempts + 1
  where notice.id in (
    select waiting.id from public.order_notices waiting
    where waiting.done_at is null and waiting.kind = 'invoiced' and waiting.attempts < 5 and waiting.created_at > now() - interval '1 day' and waiting.send_after <= now()
      and (waiting.claimed_at is null or waiting.claimed_at < now() - interval '5 minutes')
    order by waiting.created_at limit 20 for update skip locked
  )
  returning notice.id, notice.order_id, notice.kind, notice.whatsapp_at, notice.email_at;
$$;
revoke all on function public.claim_order_notices(), public.claim_invoice_notices() from public, anon, authenticated;
grant execute on function public.claim_order_notices(), public.claim_invoice_notices() to service_role;

commit;
notify pgrst, 'reload schema';
select 'LISTO: la factura le llega al cliente' as resultado;
