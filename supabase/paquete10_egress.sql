-- La Gran Vuelta · paquete 10: 📉 menos datos de salida (egress).
-- Se pega una vez en Supabase → SQL Editor → Run. Se puede volver a correr sin romper nada.
--
--   Antes, el bot bajaba TODOS los comentarios guardados (más de 125.000) cada 10 minutos, dos veces.
--   Con esta función baja solo los comentarios NUEVOS y lo demás lo guarda en su propia caché.
--   Lo de siempre (newest, bonus...) sale de lgv_export tal cual, pero sin la lista enorme de comentarios.
--   Si un video perdió o ganó comentarios por otro lado, el bot lo nota con "counts" y vuelve a bajar solo ese video.

create index if not exists ig_comments_saved_at_idx on public.ig_comments (saved_at);

create or replace function public.lgv_export_delta(s text, p_after timestamptz default null, p_post text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare meta jsonb;
begin
  if not exists (select 1 from private.config where key = 'ingest_secret' and value = s) then
    raise exception 'no autorizado';
  end if;
  meta := public.lgv_export(s) - 'rows';          -- todo lo de siempre menos la lista enorme (se calcula aquí, no viaja)
  return meta || jsonb_build_object(
    'rows', coalesce((select jsonb_agg(jsonb_build_array(c.id, c.username, c.post_id, extract(epoch from c.ts)::bigint))
                      from ig_comments c
                      where (p_post is null or c.post_id = p_post)
                        and (p_after is null or p_post is not null or c.saved_at > p_after)), '[]'::jsonb),
    'counts', coalesce((select jsonb_object_agg(post_id, n) from (select post_id, count(*) as n from ig_comments group by post_id) x), '{}'::jsonb),
    'upto', (select max(saved_at) from ig_comments));
end $$;

revoke all on function public.lgv_export_delta(text, timestamptz, text) from public;
grant execute on function public.lgv_export_delta(text, timestamptz, text) to anon, authenticated;
