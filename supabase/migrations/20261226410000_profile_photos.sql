-- La foto de perfil del cliente: una por cuenta, en "<cuenta>/perfil.jpg". Solo la ven él y la administración.
begin;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('profile-photos', 'profile-photos', false, 1048576, array['image/jpeg'])
on conflict (id) do nothing;

drop policy if exists "Accounts add their photo" on storage.objects;
create policy "Accounts add their photo" on storage.objects for insert to authenticated
  with check (bucket_id = 'profile-photos' and name = (select auth.uid())::text || '/perfil.jpg');
drop policy if exists "Accounts change their photo" on storage.objects;
create policy "Accounts change their photo" on storage.objects for update to authenticated
  using (bucket_id = 'profile-photos' and name = (select auth.uid())::text || '/perfil.jpg')
  with check (bucket_id = 'profile-photos' and name = (select auth.uid())::text || '/perfil.jpg');
drop policy if exists "Accounts remove their photo" on storage.objects;
create policy "Accounts remove their photo" on storage.objects for delete to authenticated
  using (bucket_id = 'profile-photos' and name = (select auth.uid())::text || '/perfil.jpg');
drop policy if exists "Owner and admins see photos" on storage.objects;
create policy "Owner and admins see photos" on storage.objects for select to authenticated
  using (bucket_id = 'profile-photos'
    and (split_part(name, '/', 1) = (select auth.uid())::text or (select public.has_admin_role())));

commit;
select 'LISTO: opiniones y fotos de perfil' as resultado;
