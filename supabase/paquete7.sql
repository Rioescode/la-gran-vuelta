-- La Gran Vuelta · paquete 7: 🎨 más cosas para personalizar tu corredor.
-- Se pega una vez en Supabase → SQL Editor → Run. Se puede volver a correr sin romper nada.
--
--   🐱 8 cabezas nuevas: luchador, mono, tiburón, pulpo, león, pingüino, oso, astronauta
--   🧥 ropa (clave 'r'): rayas, mochila, bufanda, chaleco salvavidas, capa, alas
--   👟 tenis (clave 'z'): rojos, azules, negros, neón, botas, aletas de buzo, dorados, de fuego
--   👕 playeras nuevas: turquesa, arena
--   🐾 mascotas nuevas: conejito, patito, zorrito, tortuga, delfín, dron, unicornito
--   Se desbloquean con horas corriendo, países a los que llegas, días de misiones completas y tramos turbo jugados.
--   lgv_my_look ahora también dice cuántos días de misiones y cuántos tramos turbo lleva cada quien.

create or replace function public.lgv_set_look(p_token uuid, p_look jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  u text := lower(private.lgv_token_user(p_token));
  sh text := coalesce(p_look->>'s', 'auto'); hat text := coalesce(p_look->>'h', 'auto'); tr text := coalesce(p_look->>'t', 'nada');
  fl boolean := coalesce((p_look->>'f')::boolean, false); hd text := coalesce(p_look->>'c', 'auto'); pt text := coalesce(p_look->>'p', 'nada');
  rp text := coalesce(p_look->>'r', 'nada'); zp text := coalesce(p_look->>'z', 'auto'); c int; mis int; tra int; lk jsonb;
begin
  if u is null then raise exception 'Verifica tu @ primero'; end if;
  if sh not in ('auto', 'rojo', 'azul', 'verde', 'morado', 'naranja', 'rosa', 'negro', 'oro', 'turquesa', 'arena')
     or hat not in ('auto', 'nada', 'gorra', 'cinta', 'sombrero', 'aureola', 'corona')
     or tr not in ('nada', 'chispas', 'fuego', 'arcoiris', 'estrellas')
     or pt not in ('nada', 'pollito', 'perro', 'gato', 'dragon', 'conejo', 'pato', 'zorro', 'tortuga', 'delfin', 'robot', 'unicornio')
     or rp not in ('nada', 'rayas', 'mochila', 'bufanda', 'salvavidas', 'capa', 'alas')
     or zp not in ('auto', 'rojos', 'azules', 'negros', 'neon', 'botas', 'aletas', 'dorados', 'fuego')
     or hd not in ('auto', 'sorpresa', 'gato', 'perro', 'rana', 'panda', 'robot', 'zorro', 'alien', 'calabaza', 'calavera', 'unicornio', 'dragon',
                   'luchador', 'mono', 'tiburon', 'pulpo', 'leon', 'pinguino', 'oso', 'astronauta') then
    raise exception 'Esa opción no existe'; end if;
  c := (select count(*) from energy_cans where username = u);
  mis := (select count(*) from rewards where username = u and kind = 'mision');
  tra := (select count(*) from tramos where username = u and finished is not null);
  if (sh in ('morado', 'naranja') and c < 3) or (sh in ('rosa', 'negro') and c < 10) or (hat = 'cinta' and c < 3)
     or (tr = 'chispas' and c < 5) or (tr = 'arcoiris' and c < 15) or (zp = 'negros' and c < 3) then
    raise exception 'Aún no lo desbloqueas: junta más latas'; end if;
  if (hd = 'pinguino' and mis < 3) or (rp = 'capa' and mis < 5) or (zp = 'neon' and mis < 1) or (pt = 'robot' and mis < 4) then
    raise exception 'Aún no lo desbloqueas: completa más misiones'; end if;
  if (hd = 'oso' and tra < 10) or (pt = 'pato' and tra < 2) or (rp = 'rayas' and tra < 3) or (zp = 'azules' and tra < 1) or (zp = 'fuego' and tra < 15) then
    raise exception 'Aún no lo desbloqueas: juega más tramos turbo'; end if;
  lk := jsonb_build_object('s', sh, 'c', hd, 'h', hat, 't', tr, 'f', fl, 'p', pt, 'r', rp, 'z', zp);
  insert into players (username, verified_at, look) values (u, now(), lk) on conflict (username) do update set look = excluded.look;
  return jsonb_build_object('ok', true, 'look', lk);
end $$;

-- tu look, y lo que llevas para desbloquear: latas, días de misiones completas, tramos turbo jugados
create or replace function public.lgv_my_look(p_token uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  with me as (select lower(private.lgv_token_user(p_token)) as u)
  select jsonb_build_object('look', (select look from players, me where username = me.u),
    'cans', (select count(*) from energy_cans, me where username = me.u),
    'mis', (select count(*) from rewards, me where username = me.u and kind = 'mision'),
    'tramos', (select count(*) from tramos, me where username = me.u and finished is not null))
$$;

revoke all on function public.lgv_set_look(uuid, jsonb) from public;
revoke all on function public.lgv_my_look(uuid) from public;
grant execute on function public.lgv_set_look(uuid, jsonb) to anon, authenticated;
grant execute on function public.lgv_my_look(uuid) to anon, authenticated;
