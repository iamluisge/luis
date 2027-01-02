-- Publicación: un mensaje a los grupos puede llevar un video, además de fotos.
-- Se puede ejecutar más de una vez.
update storage.buckets set file_size_limit = 16777216, allowed_mime_types = array['image/jpeg', 'video/mp4'] where id = 'group-photos';
select case when exists (select 1 from storage.buckets where id = 'group-photos' and 'video/mp4' = any(allowed_mime_types))
  then 'LISTO: ya puedes subir un video en Publicación' else 'FALTA: no existe el lugar de las fotos de los grupos' end as resultado;
