-- Winkel: Winky apunta en la lista de "Notificarme" a quien quiere un producto agotado, y le escribe cuando vuelve.
-- Va después de 20261226250000_assistant.sql. Se puede repetir sin problema.
begin;

-- El chat donde lo pidió. Vacío: lo pidió en la página web y se le avisa como siempre.
alter table public.stock_alerts add column if not exists ticket_id text;
alter table public.stock_alerts add column if not exists language text not null default 'es';
-- Cuándo se tomó para escribirle, para no escribirle dos veces. Si no salió, se intenta otra vez a las 6 horas.
alter table public.stock_alerts add column if not exists whatsapp_at timestamptz;
create index if not exists stock_alerts_whatsapp_idx on public.stock_alerts (created_at)
  where ticket_id is not null and seen_at is null;

-- Apunta al cliente. Devuelve las opciones en las que quedó apuntado: solo las que de verdad están agotadas.
create or replace function public.assistant_wait(p_ticket text, p_phone text, p_variants uuid[], p_language text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  buyer public.customers;
  added jsonb;
begin
  select * into buyer from public.customers where phone = p_phone;
  if buyer.id is null or not buyer.is_active then
    return '[]'::jsonb;
  end if;
  with saved as (
    insert into public.stock_alerts as alert (variant_id, customer_id, ticket_id, language)
    select variant.id, buyer.id, p_ticket, p_language
    from public.inventory_variants variant where variant.id = any (p_variants) and variant.stock = 0
    limit 200
    on conflict (variant_id, customer_id, coalesce(seller_id, '00000000-0000-0000-0000-000000000000')) where seen_at is null
    do update set ticket_id = excluded.ticket_id, language = excluded.language, whatsapp_at = null, available_at = null, emailed_at = null
    returning variant_id
  )
  select coalesce(jsonb_agg(variant_id), '[]'::jsonb) into added from saved;
  return added;
end;
$$;

-- Toma los avisos de productos que ya tienen existencias, en el orden en que se pidieron: uno por cliente y producto.
-- Si se agotó otra vez antes de avisarle, sigue esperando. Con Winky apagado no se toma ninguno.
create or replace function public.claim_stock_whatsapp()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  settings public.assistant_settings;
  claimed jsonb;
begin
  select * into settings from public.assistant_settings;
  if settings.mode is null or settings.mode = 'off' then
    return '[]'::jsonb;
  end if;
  with ready as (
    select alert.id
    from public.stock_alerts alert
    join public.inventory_variants variant on variant.id = alert.variant_id
    join public.inventory_products product on product.id = variant.product_id
    join public.customers buyer on buyer.id = alert.customer_id
    where alert.ticket_id is not null and (alert.whatsapp_at is null or alert.whatsapp_at < now() - interval '6 hours') and alert.seen_at is null and alert.seller_id is null
      and variant.stock > 0 and not product.needs_data and product.retail_price is not null
      and buyer.is_active and buyer.phone is not null
      and (settings.mode = 'on' or buyer.phone = settings.test_phone)
    order by alert.created_at limit 10
    for update of alert skip locked
  ), taken as (
    update public.stock_alerts alert set whatsapp_at = now() from ready where alert.id = ready.id
    returning alert.*
  )
  select coalesce(jsonb_agg(to_jsonb(notice) order by notice.since), '[]'::jsonb) into claimed from (
    select array_agg(taken.id) as ids, min(taken.created_at) as since, (array_agg(taken.ticket_id order by taken.created_at desc))[1] as ticket_id,
      (array_agg(taken.language order by taken.created_at desc))[1] as language, buyer.phone, buyer.first_name as name,
      variant.product_id, array_agg(variant.id) as variant_ids
    from taken
    join public.inventory_variants variant on variant.id = taken.variant_id
    join public.customers buyer on buyer.id = taken.customer_id
    group by buyer.id, variant.product_id
  ) notice;
  return claimed;
end;
$$;

-- Al cliente ya se le escribió. El producto queda guardado por su teléfono, porque su respuesta puede abrir otro chat.
create or replace function public.finish_stock_whatsapp(p_ids uuid[], p_phone text, p_item jsonb, p_log jsonb default '[]')
returns void
language sql
security definer
set search_path = ''
as $$
  update public.stock_alerts set seen_at = now(), available_at = coalesce(available_at, now()) where id = any (p_ids);
  insert into public.assistant_chats as chat (ticket_id, items) values ('tel:' || p_phone, jsonb_build_array(p_item))
  on conflict (ticket_id) do update set last_event_at = now(), items = (
    select coalesce(jsonb_agg(entry), '[]'::jsonb) from jsonb_array_elements(chat.items) entry
    where entry ->> 'product_id' <> p_item ->> 'product_id'
  ) || p_item;
  insert into public.assistant_log (phone, kind, detail)
  select p_phone, entry ->> 'kind', left(entry ->> 'detail', 500) from jsonb_array_elements(p_log) entry;
$$;

-- Lo que se le ofreció a ese teléfono y todavía no ha contestado. Se entrega una vez: pasa al chat donde contesta.
create or replace function public.assistant_offers(p_phone text)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  with taken as (delete from public.assistant_chats where ticket_id = 'tel:' || p_phone returning items)
  select coalesce((select items from taken), '[]'::jsonb);
$$;

revoke all on function public.assistant_wait(text, text, uuid[], text), public.claim_stock_whatsapp(),
  public.finish_stock_whatsapp(uuid[], text, jsonb, jsonb), public.assistant_offers(text) from public, anon, authenticated;
grant execute on function public.assistant_wait(text, text, uuid[], text), public.claim_stock_whatsapp(),
  public.finish_stock_whatsapp(uuid[], text, jsonb, jsonb), public.assistant_offers(text) to service_role;

-- Winky se presenta con más alegría. Un saludo que administración haya escrito a mano no se toca.
alter table public.assistant_settings alter column greeting set default E'¡Saludos, saludos! 🤗\n\nLe asiste Winky, su representante digital de Winkel 🏬: rápido, alegre y sin hora de almuerzo 😄';
update public.assistant_settings set greeting = default where greeting = E'Saludos 🤗\n\nLe asiste Winky, su asistente digital de Winkel 🏬';

commit;
select 'LISTO: Winky ya apunta y avisa cuando vuelve un producto' as resultado;
