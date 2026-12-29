-- Winkel: el delivery no puede subir dos veces el mismo recibo o depósito, ni se registra un producto con una foto
-- que ya tiene otro producto, ni un cliente manda un comprobante que la tienda ya había confirmado.
-- Va después de 20261229260000_phone_of_staff.sql. Se puede repetir sin problema.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

-- La huella de cada foto: ella misma en 16 × 16 puntos. "seen": lo que se leyó en el recibo.
create table if not exists public.photo_prints (
  bucket text not null,
  path text not null,
  print text not null,
  -- El archivo exacto.
  hash text,
  seen jsonb,
  created_at timestamptz not null default now(),
  primary key (bucket, path)
);
alter table public.photo_prints enable row level security;
revoke all on public.photo_prints from public, anon, authenticated;

create or replace function public.save_photo_prints(p_bucket text, p_prints jsonb)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.photo_prints (bucket, path, print, hash, seen)
  select p_bucket, item ->> 'path', item ->> 'print', item ->> 'hash', nullif(item -> 'seen', 'null'::jsonb) from jsonb_array_elements(p_prints) item
  on conflict (bucket, path) do update set print = excluded.print, hash = excluded.hash, seen = excluded.seen;
$$;

-- Las fotos de los productos, con su huella si ya la tienen. De los productos borrados se olvidan.
create or replace function public.product_photo_prints()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.photo_prints old where old.bucket = 'product-images' and old.created_at < now() - interval '1 day'
    and not exists (select 1 from public.inventory_variant_images image where image.storage_path = old.path);
  return (select coalesce(jsonb_agg(jsonb_build_object('path', image.storage_path, 'product', product.id, 'name', product.name, 'color', image.color, 'print', known.print)), '[]'::jsonb)
    from public.inventory_variant_images image
    join public.inventory_products product on product.id = image.product_id
    left join public.photo_prints known on known.bucket = 'product-images' and known.path = image.storage_path);
end;
$$;

-- Los recibos y depósitos de todos los delivery. Uno rechazado o quitado se puede volver a subir.
create or replace function public.delivery_receipts()
returns table (path text, kind text, driver text, amount numeric, created_at timestamptz, print text, hash text, seen jsonb)
language sql
stable
security definer
set search_path = ''
as $$
  select paper.path, paper.kind, paper.driver, paper.amount, paper.created_at, known.print, known.hash, known.seen
  from (
    select photo_path as path, category as kind, driver_name as driver, delivery_expenses.amount, delivery_expenses.created_at from public.delivery_expenses where status <> 'rejected'
    union all
    select photo_path, 'Depósito', driver_name, delivery_deposits.amount, delivery_deposits.created_at from public.delivery_deposits where status <> 'rejected'
  ) paper
  left join public.photo_prints known on known.bucket = 'delivery-proofs' and known.path = paper.path
  where paper.created_at > now() - interval '1 year'
  order by paper.created_at desc limit 900;
$$;

-- Los comprobantes que la tienda ya confirmó. "seen": lo que se leyó, con la referencia que comprobó administración.
create or replace function public.confirmed_vouchers()
returns table (path text, amount numeric, created_at timestamptz, print text, hash text, seen jsonb)
language sql
stable
security definer
set search_path = ''
as $$
  select payment.voucher_path, payment.amount + payment.credited, payment.created_at, known.print, coalesce(payment.image_hash, known.hash),
    coalesce(known.seen, jsonb_build_object('total', payment.reading -> 'amount', 'date', '', 'time', '')) || jsonb_build_object('number', coalesce(nullif(payment.reference, ''), known.seen ->> 'number', payment.reading ->> 'reference', ''))
  from public.customer_order_payments payment
  left join public.photo_prints known on known.bucket = 'payment-vouchers' and known.path = payment.voucher_path
  where payment.status = 'approved' and payment.voucher_path is not null
  order by payment.created_at desc limit 900;
$$;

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
    select 1 from public.customer_order_payments payment join storage.objects file on file.bucket_id = 'payment-vouchers' and file.name = payment.voucher_path
    where payment.status = 'approved' and file.metadata ->> 'eTag' = mark
  ) then
    raise exception 'VOUCHER_USED' using errcode = '22023';
  end if;
  return new;
end;
$$;
drop trigger if exists refuse_used_voucher on public.customer_order_payments;
create trigger refuse_used_voucher before insert on public.customer_order_payments for each row execute function public.refuse_used_voucher();

-- Aunque alguien se salte la página: la misma foto exacta no entra dos veces.
create or replace function public.refuse_repeated_receipt()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  mark constant text := (select metadata ->> 'eTag' from storage.objects where bucket_id = 'delivery-proofs' and name = new.photo_path);
begin
  perform pg_advisory_xact_lock(hashtext('delivery_receipts'));
  if mark is not null and exists (
    select 1 from (
      select photo_path from public.delivery_expenses where status <> 'rejected'
      union all select photo_path from public.delivery_deposits where status <> 'rejected'
    ) paper join storage.objects file on file.bucket_id = 'delivery-proofs' and file.name = paper.photo_path
    where file.metadata ->> 'eTag' = mark
  ) then
    raise exception 'REPEATED_RECEIPT' using errcode = '22023';
  end if;
  return new;
end;
$$;
drop trigger if exists refuse_repeated_receipt on public.delivery_expenses;
create trigger refuse_repeated_receipt before insert on public.delivery_expenses for each row execute function public.refuse_repeated_receipt();
drop trigger if exists refuse_repeated_receipt on public.delivery_deposits;
create trigger refuse_repeated_receipt before insert on public.delivery_deposits for each row execute function public.refuse_repeated_receipt();

revoke all on function public.save_photo_prints(text, jsonb), public.product_photo_prints(), public.delivery_receipts(), public.confirmed_vouchers(), public.refuse_used_voucher(), public.refuse_repeated_receipt() from public, anon, authenticated;
grant execute on function public.save_photo_prints(text, jsonb), public.product_photo_prints(), public.delivery_receipts(), public.confirmed_vouchers() to service_role;

commit;
notify pgrst, 'reload schema';
select 'LISTO: recibos y fotos repetidas' as resultado;
