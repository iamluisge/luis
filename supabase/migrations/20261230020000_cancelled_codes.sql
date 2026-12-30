-- Winkel: cancelar el código de un cliente. Se le avisa solo por WhatsApp, y la única forma de reactivarlo es
-- depositar RD$390 y que administración confirme ese pago.
-- Va después de 20261230010000_forgotten_exits.sql. Se puede repetir sin problema.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

-- El depósito para activar un código. No es de ningún pedido ni es el envío.
create table if not exists public.code_deposits (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers(id) on delete cascade,
  amount numeric(12, 2) not null default 390 check (amount > 0),
  voucher_path text not null unique,
  status text not null default 'submitted' check (status in ('submitted', 'approved', 'rejected')),
  reason text check (length(reason) <= 300),
  reading jsonb,
  reference text check (length(reference) <= 80),
  reference_key text generated always as (public.voucher_reference_key(reference)) stored,
  image_hash text,
  credited numeric(12, 2) not null default 0 check (credited >= 0),
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null,
  -- Vacío: lo mandó el cliente desde la página.
  created_by_name text,
  reviewed_at timestamptz,
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_by_name text
);
create index if not exists code_deposits_customer_idx on public.code_deposits (customer_id, created_at desc);
create unique index if not exists code_deposits_pending_idx on public.code_deposits (customer_id) where status = 'submitted';
create unique index if not exists code_voucher_reference_once on public.code_deposits (reference_key) where status = 'approved';
create unique index if not exists code_voucher_image_once on public.code_deposits (image_hash) where status = 'approved';
alter table public.code_deposits enable row level security;
revoke all on public.code_deposits from public, anon, authenticated;
drop trigger if exists note_staff_work on public.code_deposits;
create trigger note_staff_work after insert or update or delete on public.code_deposits for each row execute function public.note_staff_work();

-- Un mismo comprobante no sirve dos veces: ni en otro pedido ni para otro código -----------------------------
create or replace function public.check_voucher(p_voucher text)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_voucher is null or split_part(p_voucher, '/', 1) <> (select auth.uid())::text
    or not exists (select 1 from storage.objects where bucket_id = 'payment-vouchers' and name = p_voucher)
    or exists (select 1 from public.customer_order_payments where voucher_path = p_voucher)
    or exists (select 1 from public.code_deposits where voucher_path = p_voucher)
  then
    raise exception 'VOUCHER_REQUIRED' using errcode = '22023';
  end if;
end;
$$;
revoke all on function public.check_voucher(text) from public, anon, authenticated;

create or replace function public.confirmed_vouchers()
returns table (path text, amount numeric, created_at timestamptz, print text, hash text, seen jsonb)
language sql
stable
security definer
set search_path = ''
as $$
  select payment.voucher_path, payment.amount + payment.credited, payment.created_at, known.print, coalesce(payment.image_hash, known.hash),
    coalesce(known.seen, jsonb_build_object('total', payment.reading -> 'amount', 'date', '', 'time', '')) || jsonb_build_object('number', coalesce(nullif(payment.reference, ''), known.seen ->> 'number', payment.reading ->> 'reference', ''))
  from (
    select voucher_path, amount, credited, created_at, image_hash, reading, reference from public.customer_order_payments where status = 'approved' and voucher_path is not null
    union all
    select voucher_path, amount, credited, created_at, image_hash, reading, reference from public.code_deposits where status = 'approved'
  ) payment
  left join public.photo_prints known on known.bucket = 'payment-vouchers' and known.path = payment.voucher_path
  order by payment.created_at desc limit 900;
$$;
revoke all on function public.confirmed_vouchers() from public, anon, authenticated;
grant execute on function public.confirmed_vouchers() to service_role;

create or replace function public.refuse_used_voucher()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  mark constant text := (select metadata ->> 'eTag' from storage.objects where bucket_id = 'payment-vouchers' and name = new.voucher_path);
begin
  if new.status = 'submitted' and mark is not null and exists (
    select 1 from (
      select voucher_path from public.customer_order_payments where status = 'approved'
      union all select voucher_path from public.code_deposits where status = 'approved'
    ) payment join storage.objects file on file.bucket_id = 'payment-vouchers' and file.name = payment.voucher_path
    where file.metadata ->> 'eTag' = mark
  ) then
    raise exception 'VOUCHER_USED' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function public.refuse_used_voucher() from public, anon, authenticated;
drop trigger if exists refuse_used_voucher on public.code_deposits;
create trigger refuse_used_voucher before insert on public.code_deposits for each row execute function public.refuse_used_voucher();

-- Al confirmar, se mira también el otro cuaderno: el de los pedidos o el de los códigos.
create or replace function public.voucher_once_everywhere()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  reference_wanted constant text := public.voucher_reference_key(new.reference);
  used boolean;
begin
  if new.status <> 'approved' or (tg_op = 'UPDATE' and old.status = 'approved') then return new; end if;
  perform pg_advisory_xact_lock(hashtext('approved_vouchers'));
  if tg_table_name = 'code_deposits' then
    used := exists (select 1 from public.customer_order_payments where status = 'approved' and (reference_key = reference_wanted or image_hash = new.image_hash));
  else
    used := exists (select 1 from public.code_deposits where status = 'approved' and (reference_key = reference_wanted or image_hash = new.image_hash));
  end if;
  if used then raise exception 'voucher_reference_once' using errcode = '23505'; end if;
  return new;
end;
$$;
revoke all on function public.voucher_once_everywhere() from public, anon, authenticated;
drop trigger if exists voucher_once_everywhere on public.code_deposits;
create trigger voucher_once_everywhere before insert or update on public.code_deposits for each row execute function public.voucher_once_everywhere();
drop trigger if exists voucher_once_everywhere on public.customer_order_payments;
create trigger voucher_once_everywhere before insert or update on public.customer_order_payments for each row execute function public.voucher_once_everywhere();

create or replace function public.voucher_matches(p_reference text, p_hash text, p_except uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', payment.id, 'status', payment.status, 'amount', payment.amount, 'created_at', payment.created_at,
      'reference', payment.reference, 'same_photo', payment.image_hash = p_hash, 'order_number', payment.order_number, 'customer_code', customer.code,
      'customer', concat_ws(' ', customer.first_name, customer.last_name)
    ) order by payment.created_at), '[]'::jsonb)
    from (
      select sent.id, sent.status, sent.amount, sent.created_at, sent.reference, sent.reference_key, sent.image_hash, placed.number as order_number, placed.customer_id
      from public.customer_order_payments sent join public.customer_orders placed on placed.id = sent.order_id
      union all
      -- Sin número de pedido: fue para activar un código.
      select id, status, amount, created_at, reference, reference_key, image_hash, null, customer_id from public.code_deposits
    ) payment
    join public.customers customer on customer.id = payment.customer_id
    where payment.id is distinct from p_except
      and (payment.reference_key = public.voucher_reference_key(p_reference) or payment.image_hash = p_hash)
  );
end;
$$;

create or replace function public.admin_save_voucher_reading(p_payment uuid, p_reading jsonb, p_reference text, p_hash text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  update public.customer_order_payments
  set reading = p_reading, reference = nullif(trim(p_reference), ''), image_hash = p_hash
  where id = p_payment and status = 'submitted';
  update public.code_deposits
  set reading = p_reading, reference = nullif(trim(p_reference), ''), image_hash = p_hash
  where id = p_payment and status = 'submitted';
end;
$$;

-- Los mensajes de WhatsApp: salen solos, en la misma fila de los demás avisos -------------------------------
alter table public.whatsapp_queue drop constraint if exists whatsapp_queue_kind_check;
alter table public.whatsapp_queue add constraint whatsapp_queue_kind_check check (kind in ('due', 'route', 'inactive', 'price', 'location', 'cancelled', 'reactivated'));

-- Las mismas razones que el cliente lee en la página: components/cancelled-gate.tsx.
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
    message := format(E'✅ *¡Tu código está activo otra vez!*\n\nHola, %s. Confirmamos tu depósito de RD$390 y tu código *%s* ya fue reactivado.\n\nDesde este momento puedes comprar y hacer apartados en www.winkel.com.do y con nuestras representantes.\n\nTe damos la bienvenida de nuevo con toda la confianza. Solo te pedimos cuidar tu código: si otro pedido no se recibe, se cancelará para siempre y el depósito no se devuelve.\n\n¡Gracias por cumplir!\n*Winkel*', new.first_name, new.code);
  else
    message := format(E'🚨 *ALERTA: tu código fue cancelado*\n\nHola, %s. Te informamos que tu código de cliente *%s* en Winkel fue *CANCELADO*.\n\nCada pedido lo separamos, lo preparamos y lo enviamos confiando en la palabra del cliente. Cancelamos un código cuando esa palabra no se cumple:\n• Pedidos que se envían y no se reciben.\n• Apartados que se hacen y luego se dejan perder.\n• Pedidos cancelados a última hora.\n• Compromisos con la tienda que quedan mal.\n\nMientras tu código esté cancelado, no podrás comprar ni hacer apartados en la página web ni con nuestras representantes.\n\n', new.first_name, new.code)
      || case when new.permanently_cancelled then
        E'Tu código ya se había reactivado antes, por eso esta cancelación es *definitiva* y no se puede reactivar.\n\n*Winkel*'
      else
        E'*La única forma de activarlo* es con un depósito de *RD$390*. Ese es el precio de activar el código: no es el costo de envío ni se descuenta de tus compras.\n\n1️⃣ Entra a tu cuenta en www.winkel.com.do y pulsa «Reactivar el código».\n2️⃣ Haz el depósito y sube la foto del comprobante.\n3️⃣ Cuando confirmemos el pago, tu código se activa.\n\nSi después de activarlo otro pedido no se recibe, el código se cancelará para siempre.\n\n*Winkel*'
      end;
  end if;
  insert into public.whatsapp_queue (kind, customer_id, phone, name, body, variables)
  values (kind_now, new.id, new.phone, new.first_name, message, jsonb_build_array(new.first_name, new.code))
  on conflict do nothing;
  return null;
end;
$$;
revoke all on function public.tell_customer_about_code() from public, anon, authenticated;
drop trigger if exists tell_customer_about_code on public.customers;
create trigger tell_customer_about_code after update of is_active on public.customers
  for each row when (old.is_active is distinct from new.is_active) execute function public.tell_customer_about_code();

-- Igual que antes, y los avisos de un código van delante de los demás recordatorios.
create or replace function public.claim_whatsapp_queue()
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  claimed jsonb;
  reminders boolean;
  locations boolean;
begin
  perform pg_advisory_xact_lock(hashtext('whatsapp_queue'));
  -- Se quedó a medias: no se sabe si salió, y no se repite.
  update public.whatsapp_queue set status = 'failed', done_at = now() where status = 'sending' and claimed_at < now() - interval '2 minutes';
  -- El apartado ya se finalizó o se anuló, o la ruta era de ayer.
  update public.whatsapp_queue waiting set status = 'cancelled', done_at = now()
  where waiting.status = 'waiting' and (
    (waiting.kind <> 'location' and waiting.order_id is not null and not exists (select 1 from public.customer_orders placed where placed.id = waiting.order_id and placed.status = 'reserved'))
    or (waiting.kind in ('route', 'location') and (waiting.created_at at time zone 'America/Santo_Domingo')::date <> public.store_day()));
  reminders := public.whatsapp_queue_turn('due');
  locations := public.whatsapp_queue_turn('location');
  with next as (
    -- Uno solo. Las ubicaciones van primero: el delivery ya está por salir.
    select id from public.whatsapp_queue where status = 'waiting' and send_after <= now() and case when kind = 'location' then locations else reminders end
    order by (kind = 'location') desc, (kind in ('cancelled', 'reactivated')) desc, id limit 1 for update skip locked
  ), taken as (
    update public.whatsapp_queue line set status = 'sending', claimed_at = now(), attempts = line.attempts + 1
    from next where next.id = line.id
    returning line.id, line.kind, line.phone, line.name, line.body, line.variables
  )
  select coalesce(jsonb_agg(to_jsonb(taken) order by taken.id), '[]') into claimed from taken;
  return claimed;
end;
$$;
revoke all on function public.claim_whatsapp_queue() from public, anon, authenticated;
grant execute on function public.claim_whatsapp_queue() to service_role;

-- Cancelar y reactivar ---------------------------------------------------------------------------------------
drop function if exists public.admin_set_customer_status(uuid, boolean);
create or replace function public.admin_set_customer_status(p_customer uuid, p_active boolean, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  -- Ni administración lo activa a mano: hace falta el depósito confirmado.
  if p_active is distinct from false then
    raise exception 'DEPOSIT_REQUIRED' using errcode = '22023';
  end if;
  update public.customers
  set is_active = false,
      cancel_reason = 'Cancelado por administración' || coalesce(': ' || nullif(left(trim(p_reason), 200), ''), ''),
      status_changed_at = clock_timestamp(),
      status_changed_by = (select auth.uid())
  where id = p_customer and is_active;
end;
$$;
revoke all on function public.admin_set_customer_status(uuid, boolean, text) from public, anon;
grant execute on function public.admin_set_customer_status(uuid, boolean, text) to authenticated;

-- Lo manda el cliente desde la página, o quien lo atiende si se lo envió por WhatsApp.
create or replace function public.submit_code_deposit(p_voucher text, p_customer uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  buyer public.customers;
begin
  if (select auth.uid()) is null then
    raise exception 'AUTH_REQUIRED' using errcode = '42501';
  end if;
  if p_customer is null then
    select * into buyer from public.customers where profile_id = (select auth.uid()) for update;
  else
    perform public.require_order_staff(array['admin', 'seller']);
    select * into buyer from public.customers where id = p_customer for update;
  end if;
  if buyer.id is null or buyer.is_active or exists (select 1 from public.code_deposits where customer_id = buyer.id and status = 'submitted') then
    raise exception 'WRONG_STATUS' using errcode = '22023';
  end if;
  if buyer.permanently_cancelled then
    raise exception 'CODE_PERMANENTLY_CANCELLED' using errcode = '22023';
  end if;
  perform public.check_voucher(p_voucher);
  insert into public.code_deposits (customer_id, voucher_path, created_by, created_by_name)
  values (buyer.id, p_voucher, (select auth.uid()), case when p_customer is not null then (select full_name from public.profiles where id = (select auth.uid())) end);
end;
$$;
revoke all on function public.submit_code_deposit(text, uuid) from public, anon;
grant execute on function public.submit_code_deposit(text, uuid) to authenticated;

-- Lo que ve en la página quien tiene el código cancelado: cómo va su depósito.
create or replace function public.my_code_notice()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'status', case when buyer.is_active then 'active' when buyer.permanently_cancelled then 'permanent' else 'cancelled' end,
    'name', buyer.first_name, 'code', buyer.code,
    'deposit', (select sent.status from public.code_deposits sent where sent.customer_id = buyer.id and sent.created_at >= buyer.status_changed_at order by sent.created_at desc limit 1),
    'reason', (select sent.reason from public.code_deposits sent where sent.customer_id = buyer.id and sent.created_at >= buyer.status_changed_at order by sent.created_at desc limit 1))
  from public.customers buyer where buyer.profile_id = (select auth.uid());
$$;
revoke all on function public.my_code_notice() from public, anon;
grant execute on function public.my_code_notice() to authenticated;

-- Para Clientes: quién ya mandó su depósito y falta confirmarlo.
create or replace function public.pending_code_deposits()
returns uuid[]
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin', 'seller']);
  return (select coalesce(array_agg(customer_id), '{}') from public.code_deposits where status = 'submitted');
end;
$$;
revoke all on function public.pending_code_deposits() from public, anon;
grant execute on function public.pending_code_deposits() to authenticated;

create or replace function public.admin_code_deposits(p_state text, p_search text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin']);
  return (
    select coalesce(jsonb_agg(to_jsonb(listed) order by listed.created_at desc), '[]'::jsonb)
    from (
      select sent.id, sent.status, sent.amount, sent.credited, sent.voucher_path, sent.reading, sent.reference, sent.image_hash, sent.reason,
        sent.created_at, sent.created_by_name as sent_by, sent.reviewed_by_name as reviewed_by,
        concat_ws(' ', buyer.first_name, buyer.last_name) as customer, buyer.code, buyer.phone
      from public.code_deposits sent join public.customers buyer on buyer.id = sent.customer_id
      where sent.status = case p_state when 'pending' then 'submitted' else p_state end
        and (coalesce(trim(p_search), '') = '' or position(lower(trim(p_search)) in lower(concat_ws(' ', buyer.first_name, buyer.last_name, buyer.code, buyer.phone, sent.reference))) > 0)
      order by sent.created_at desc limit 100
    ) listed
  );
end;
$$;
revoke all on function public.admin_code_deposits(text, text) from public, anon;
grant execute on function public.admin_code_deposits(text, text) to authenticated;

-- La única puerta para activar un código otra vez.
create or replace function public.admin_review_code_deposit(p_deposit uuid, p_approve boolean, p_reason text default null, p_reference text default null, p_hash text default null, p_received numeric default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  sent public.code_deposits;
  buyer public.customers;
  extra numeric;
begin
  perform public.require_order_staff(array['admin']);
  select * into buyer from public.customers where id = (select customer_id from public.code_deposits where id = p_deposit) for update;
  select * into sent from public.code_deposits where id = p_deposit for update;
  if sent.id is null or sent.status <> 'submitted' or p_approve is null or (p_approve and (buyer.is_active or buyer.permanently_cancelled)) then
    raise exception 'WRONG_STATUS' using errcode = '22023';
  end if;
  extra := case when p_approve then round(coalesce(p_received, sent.amount), 2) - sent.amount else 0 end;
  if extra < 0 then
    raise exception 'RECEIVED_LESS' using errcode = '22023';
  end if;
  if p_approve and public.voucher_reference_key(p_reference) is null and nullif(trim(p_hash), '') is null then
    raise exception 'VOUCHER_UNCHECKED' using errcode = '22023';
  end if;
  update public.code_deposits set status = case when p_approve then 'approved' else 'rejected' end,
    reason = case when p_approve then null else nullif(left(trim(p_reason), 300), '') end, credited = extra,
    reference = coalesce(nullif(trim(p_reference), ''), case when not p_approve then reference end), image_hash = coalesce(p_hash, image_hash),
    reviewed_at = now(), reviewed_by = (select auth.uid()), reviewed_by_name = (select full_name from public.profiles where id = (select auth.uid()))
  where id = p_deposit;
  if not p_approve then return; end if;
  -- Lo que depositó de más queda a su favor.
  if extra > 0 then
    perform public.add_credit(buyer.id, extra, 'excess', null, null, 'Depositó de más al activar su código');
  end if;
  update public.customers
  set is_active = true, cancel_reason = null, reactivated_at = clock_timestamp(), reactivated_by = (select auth.uid()),
      reactivation_deposit = sent.amount, status_changed_at = clock_timestamp(), status_changed_by = (select auth.uid())
  where id = buyer.id;
end;
$$;
revoke all on function public.admin_review_code_deposit(uuid, boolean, text, text, text, numeric) from public, anon;
grant execute on function public.admin_review_code_deposit(uuid, boolean, text, text, text, numeric) to authenticated;

-- El numerito de Pagos y depósitos cuenta también estos.
create or replace function public.order_counts()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
declare
  counts jsonb;
  due integer;
  transfers integer;
begin
  perform public.require_order_staff(array['admin', 'seller', 'packer']);
  select coalesce(jsonb_object_agg(status, total), '{}'::jsonb) into counts from (
    select status, count(*) as total from public.customer_orders
    where status not in ('delivered', 'voided', 'cancelled', 'expired') group by status
  ) open_orders;
  select count(*) into due from public.customer_orders
  where status = 'reserved' and paid = 0 and created_at <= now() - interval '7 days'
    and (select public.has_staff_role(array['admin', 'seller']));
  -- Comprobantes que subieron los delivery al cobrar y faltan por confirmar.
  select count(*) into transfers from public.customer_order_payments payment
  join public.customer_orders placed on placed.id = payment.order_id
  where payment.status = 'submitted' and placed.status = 'packed';
  return counts || jsonb_build_object('due', due, 'transfers', transfers, 'deposits', case when (select public.has_admin_role()) then
    (select count(*) from public.delivery_deposits where status = 'pending') + (select count(*) from public.code_deposits where status = 'submitted')
  else 0 end);
end;
$$;

-- El correo del cliente en su ficha ---------------------------------------------------------------------------
-- El que se anota en la tienda, si quiere darlo. Quien tiene cuenta en la página usa el de su cuenta.
alter table public.customers add column if not exists email text;
alter table public.customers drop constraint if exists customers_email_check;
alter table public.customers add constraint customers_email_check check (email is null or (length(email) <= 254 and email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'));
grant insert (email), update (email) on public.customers to authenticated;

create or replace function public.customer_web_emails(p_customers uuid[])
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin', 'seller']);
  return (
    select coalesce(jsonb_object_agg(buyer.id, account.email), '{}'::jsonb)
    from public.customers buyer join auth.users account on account.id = buyer.profile_id
    where buyer.id = any (p_customers) and account.email is not null
  );
end;
$$;
revoke all on function public.customer_web_emails(uuid[]) from public, anon;
grant execute on function public.customer_web_emails(uuid[]) to authenticated;

commit;
notify pgrst, 'reload schema';
select 'LISTO: códigos cancelados y su reactivación' as resultado;
