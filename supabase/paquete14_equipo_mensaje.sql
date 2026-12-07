-- La Gran Vuelta · paquete 14: 💬 «¿por qué unirte a mi equipo?»
-- Se pega una vez en Supabase → SQL Editor → Run. Se puede volver a correr. Necesita paquete8.sql antes.
--   · quien creó el equipo escribe un mensaje corto (hasta 120 letras, sin links) que sale en la lista de equipos
--   · lgv_crews ahora también manda el mensaje y quién lo creó

alter table public.crews add column if not exists pitch text;

create or replace function public.lgv_crew_pitch(p_token uuid, p_pitch text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u text := lower(private.lgv_token_user(p_token)); c text; m text := btrim(regexp_replace(coalesce(p_pitch, ''), '\s+', ' ', 'g'));
begin
  if u is null then raise exception 'Verifica tu @ primero'; end if;
  select code into c from crews where owner = u;
  if c is null then raise exception 'Solo quien creó el equipo puede escribir el mensaje'; end if;
  if length(m) > 120 then raise exception 'Máximo 120 letras'; end if;
  if m ~* '(https?:|www\.|\.com|\.net|\.org)' then raise exception 'Sin links en el mensaje'; end if;
  update crews set pitch = nullif(m, '') where code = c;
  return jsonb_build_object('ok', true, 'code', c);
end $$;

create or replace function public.lgv_crews()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select jsonb_object_agg(c.code, jsonb_build_object('name', c.name, 'color', c.color, 'owner', c.owner, 'pitch', c.pitch,
      'members', (select jsonb_agg(m.username order by m.joined) from crew_members m where m.code = c.code)))
    from crews c), '{}'::jsonb)
$$;

revoke all on function public.lgv_crew_pitch(uuid, text) from public;
grant execute on function public.lgv_crew_pitch(uuid, text) to anon, authenticated;
revoke all on function public.lgv_crews() from public;
grant execute on function public.lgv_crews() to anon, authenticated;
