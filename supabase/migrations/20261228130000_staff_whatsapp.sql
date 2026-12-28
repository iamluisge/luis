-- Winkel: el WhatsApp de cada empleado, para que salga en la hoja de embalaje de sus pedidos.
-- Va después de 20261228120000_owner_status.sql. Se puede repetir sin problema.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

-- Aparte del teléfono de la cuenta: el mismo número puede ser también el de una cuenta de cliente.
alter table public.profiles add column if not exists whatsapp text check (whatsapp ~ '^[0-9]{10}$');

create or replace function public.admin_set_staff_whatsapp(p_account uuid, p_whatsapp text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  digits text := regexp_replace(regexp_replace(coalesce(p_whatsapp, ''), '[^0-9]', '', 'g'), '^1([0-9]{10})$', '\1');
begin
  if (select auth.uid()) is null or not (select public.has_admin_role()) then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  if digits <> '' and length(digits) <> 10 then
    raise exception 'INVALID_WHATSAPP' using errcode = '22023';
  end if;
  -- La cuenta del administrador principal solo la cambia él.
  if exists (select 1 from public.profiles where id = p_account and is_owner and id <> (select auth.uid())) then
    raise exception 'OWNER_ONLY' using errcode = '42501';
  end if;
  update public.profiles set whatsapp = nullif(digits, '') where id = p_account and role <> 'customer';
  if not found then
    raise exception 'ACCOUNT_NOT_ELIGIBLE' using errcode = '22023';
  end if;
end;
$$;
revoke all on function public.admin_set_staff_whatsapp(uuid, text) from public, anon;
grant execute on function public.admin_set_staff_whatsapp(uuid, text) to authenticated;

-- Paquetería imprime las hojas y no puede ver las cuentas de los demás: solo recibe estos números.
create or replace function public.staff_whatsapps()
returns table (id uuid, whatsapp text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.require_order_staff(array['admin', 'seller', 'packer']);
  return query select p.id, p.whatsapp from public.profiles p where p.role <> 'customer' and p.whatsapp is not null;
end;
$$;
revoke all on function public.staff_whatsapps() from public, anon;
grant execute on function public.staff_whatsapps() to authenticated;

notify pgrst, 'reload schema';
commit;
select 'LISTO: ya puedes poner el WhatsApp de cada empleado' as resultado;
