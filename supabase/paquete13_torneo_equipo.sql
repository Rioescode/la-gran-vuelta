-- La Gran Vuelta · paquete 13: 🏆🤝 al Torneo solo se entra con equipo.
-- Se pega una vez en Supabase → SQL Editor → Run. Se puede volver a correr. Necesita paquete11_torneo.sql y paquete8.sql antes.
-- (Los que ya estaban inscritos sin equipo siguen inscritos; para quitarlos, ver la última línea.)

create or replace function public.lgv_torneo_join(p_token uuid, p_id text default 'puente')
returns jsonb language plpgsql security definer set search_path = public as $$
declare u text := lower(private.lgv_token_user(p_token)); t torneos;
begin
  if u is null then return jsonb_build_object('error', 'Primero verifica tu @'); end if;
  select * into t from torneos where id = p_id; if not found then return jsonb_build_object('error', 'No hay torneo'); end if;
  if now() >= t.reg_end then return jsonb_build_object('error', 'La inscripción ya cerró'); end if;
  if not exists (select 1 from crew_members where username = u) then return jsonb_build_object('error', 'Primero únete a un equipo (COMUNIDAD → Equipo)'); end if;
  insert into torneo_inscritos (torneo, username) values (p_id, u) on conflict do nothing;
  return public.lgv_torneo(p_token, p_id);
end $$;

revoke all on function public.lgv_torneo_join(uuid, text) from public;
grant execute on function public.lgv_torneo_join(uuid, text) to anon, authenticated;

-- opcional: quitar a los inscritos que no tienen equipo
-- delete from torneo_inscritos i where not exists (select 1 from crew_members m where m.username = i.username);
