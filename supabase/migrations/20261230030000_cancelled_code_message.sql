-- Winkel: el mensaje de WhatsApp del código cancelado, más corto y claro.
-- Va después de 20261230020000_cancelled_codes.sql. Se puede repetir sin problema.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

create or replace function public.tell_customer_about_code()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  kind_now constant text := case when new.is_active then 'reactivated' else 'cancelled' end;
  message text;
begin
  -- Lo que estaba por salir y ya no es verdad.
  update public.whatsapp_queue set status = 'cancelled', done_at = now()
  where customer_id = new.id and status = 'waiting' and kind in ('cancelled', 'reactivated');
  if new.phone is null then return null; end if;

  if new.is_active then
    message := format(E'✅ *Tu código está activo otra vez*\n\nHola, %s. Confirmamos tu depósito: ya puedes comprar con tu código *%s*.\n\nCuídalo: si otro pedido no se recibe, se cancela para siempre.\n\n*Winkel*', new.first_name, new.code);
  else
    message := format(E'🚨 *Tu código fue cancelado*\n\nHola, %s. Cancelamos tu código *%s* por pedidos no recibidos o compromisos incumplidos.\n\n', new.first_name, new.code)
      || case
        when new.permanently_cancelled then E'Esta cancelación es *definitiva*.'
        -- Solo quien tiene cuenta en la página la necesita para reactivarlo.
        when new.profile_id is not null then E'*Para reactivarlo:* deposita *RD$390* y sube el comprobante en tu cuenta de www.winkel.com.do, o envíalo por aquí.'
        else E'*Para reactivarlo:* deposita *RD$390* y envía el comprobante por aquí.'
      end || E'\n\n*Winkel*';
  end if;
  insert into public.whatsapp_queue (kind, customer_id, phone, name, body, variables)
  values (kind_now, new.id, new.phone, new.first_name, message, jsonb_build_array(new.first_name, new.code))
  on conflict do nothing;
  return null;
end;
$$;
revoke all on function public.tell_customer_about_code() from public, anon, authenticated;

commit;
select 'LISTO: mensaje del código cancelado' as resultado;
