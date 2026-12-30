-- Publicación: que siga con lo próximo después de cada foto o texto. Supabase no acepta cambios sin "where", y la fila se quedaba parada en el primer mensaje.
-- Pega TODO este archivo en Supabase > SQL Editor y pulsa Run.
begin;

-- "sent": salió. "retry": todavía no se pudo, y se intenta en 10 segundos. Con cualquier otra cosa se detiene y dice por qué.
create or replace function public.finish_group_step(p_id bigint, p_result text, p_message text default null)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  post public.group_posts;
  total integer;
begin
  perform pg_advisory_xact_lock(hashtext('group_posts'));
  select * into post from public.group_posts where id = p_id and claimed_at is not null for update;
  if post.id is null then return; end if;
  total := cardinality(post.photos);
  if p_result = 'sent' then
    update public.group_posts set step = step + 1, attempts = 0, problem = null, claimed_at = null, last_message = coalesce(p_message, last_message),
      -- Si se detuvo mientras salía, se queda detenido.
      status = case when status = 'waiting' and step = total then 'sent' else status end,
      done_at = case when step = total then now() else done_at end
    where id = p_id;
    update public.group_posts_clock set next_at = now() + case when post.step + 1 < total then interval '1 second' else interval '3 seconds' end where id;
  elsif p_result = 'retry' and post.attempts < 15 then
    update public.group_posts set claimed_at = null where id = p_id;
    update public.group_posts_clock set next_at = now() + interval '10 seconds' where id;
  else
    update public.group_posts set claimed_at = null, problem = case when p_result = 'retry' then 'unconfirmed' else p_result end,
      status = case when status = 'waiting' then 'failed' else status end where id = p_id;
  end if;
end;
$$;

commit;
notify pgrst, 'reload schema';
select 'LISTO: la publicación sigue con lo próximo' as resultado;
