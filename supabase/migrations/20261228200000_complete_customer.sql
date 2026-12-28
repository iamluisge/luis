-- A quien está registrado a medias Winky le completa solo lo que falta. Antes se intentaba
-- crear de nuevo con los datos incompletos, y la base de datos lo rechazaba.
begin;

create or replace function public.assistant_register(
  p_phone text, p_first_name text, p_last_name text,
  p_province text, p_municipality text, p_sector text, p_address text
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
    insert into public.customers (first_name, last_name, phone, province, municipality, sector, address)
    values (p_first_name, p_last_name, p_phone, p_province, p_municipality, p_sector, p_address)
    on conflict (phone) do nothing
    returning * into buyer;
    -- Lo registraron en ese mismo momento por otro lado.
    if buyer.id is null then
      select * into buyer from public.customers where phone = p_phone for update;
    end if;
  end if;
  if not buyer.is_active then
    raise exception 'CUSTOMER_CODE_CANCELLED' using errcode = '22023';
  end if;
  if buyer.needs_data then
    -- El municipio va con su provincia: si falta uno de los dos, se ponen juntos.
    update public.customers set
      last_name = coalesce(last_name, p_last_name),
      province = case when province is null or municipality is null then coalesce(p_province, province) else province end,
      municipality = case when province is null or municipality is null then coalesce(p_municipality, municipality) else municipality end,
      sector = coalesce(sector, p_sector), address = coalesce(address, p_address)
    where id = buyer.id returning * into buyer;
  end if;
  return jsonb_build_object('code', buyer.code, 'name', buyer.first_name);
end;
$$;
revoke all on function public.assistant_register(text, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.assistant_register(text, text, text, text, text, text, text) to service_role;

commit;
notify pgrst, 'reload schema';
select 'LISTO: Winky completa los datos' as resultado;
