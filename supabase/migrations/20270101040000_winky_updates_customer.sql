-- Winky corrige por WhatsApp los datos del cliente que le escribe: nombre, apellido, provincia, municipio, sector y dirección.
-- Solo los del dueño de ese número. El teléfono, el correo y el código no se cambian por aquí.
-- Se puede repetir sin problema.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

-- Lo que llega vacío se queda como está. Sin ningún dato, solo dice lo que hay guardado.
create or replace function public.assistant_update_customer(
  p_phone text, p_first_name text default null, p_last_name text default null, p_province text default null,
  p_municipality text default null, p_sector text default null, p_address text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  buyer public.customers;
begin
  if public.dominican_phone(p_phone) is distinct from p_phone then
    raise exception 'INVALID_PHONE' using errcode = '22023';
  end if;
  select * into buyer from public.customers where phone = p_phone for update;
  if buyer.id is null then
    return null;
  end if;
  if num_nonnulls(p_first_name, p_last_name, p_province, p_municipality, p_sector, p_address) > 0 then
    if not buyer.is_active then
      raise exception 'CUSTOMER_CODE_CANCELLED' using errcode = '22023';
    end if;
    -- La provincia y el municipio van juntos: de ellos sale la ruta.
    if num_nonnulls(p_province, p_municipality) = 1
      or length(trim(coalesce(p_first_name, 'xx'))) not between 2 and 60 or length(trim(coalesce(p_last_name, 'xx'))) not between 2 and 60
      or length(trim(coalesce(p_province, 'xx'))) not between 2 and 80 or length(trim(coalesce(p_municipality, 'xx'))) not between 2 and 80
      or length(trim(coalesce(p_sector, 'xx'))) not between 2 and 80 or length(trim(coalesce(p_address, 'xxxxx'))) not between 5 and 250 then
      raise exception 'INVALID_DATA' using errcode = '22023';
    end if;
    update public.customers set
      first_name = coalesce(p_first_name, first_name), last_name = coalesce(p_last_name, last_name),
      province = coalesce(p_province, province), municipality = coalesce(p_municipality, municipality),
      sector = coalesce(p_sector, sector), address = coalesce(p_address, address)
    where id = buyer.id returning * into buyer;
    if num_nonnulls(p_first_name, p_last_name) > 0 then
      update public.profiles set full_name = concat_ws(' ', buyer.first_name, buyer.last_name)
      where id = buyer.profile_id and role = 'customer';
    end if;
  end if;
  return jsonb_build_object('first_name', buyer.first_name, 'last_name', buyer.last_name, 'province', buyer.province,
    'municipality', buyer.municipality, 'sector', buyer.sector, 'address', buyer.address,
    -- Lo que ya está en camino de entregarse lleva la dirección: hay que avisarle a la tienda.
    'order', (select placed.number from public.customer_orders placed where placed.customer_id = buyer.id and placed.number is not null
      and placed.status not in ('reserved', 'expired', 'cancelled', 'voided', 'received', 'delivered') order by placed.created_at desc limit 1));
end;
$$;

revoke all on function public.assistant_update_customer(text, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.assistant_update_customer(text, text, text, text, text, text, text) to service_role;

commit;
notify pgrst, 'reload schema';
select 'LISTO: Winky corrige los datos de los clientes' as resultado;
