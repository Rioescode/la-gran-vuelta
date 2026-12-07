-- La Gran Vuelta · paquete 16: 🏁 CIRCUITOS, ⚔️ DUELO, 🏅 INSIGNIAS, 🥫 MINIJUEGO y 🏁 accesorios nuevos
-- Se pega una vez en Supabase → SQL Editor → Run. Se puede volver a correr. Necesita paquete15_carrera_plus.sql y paquete7.sql antes.
--   · ⚔️ lgv_race_ghost: la mejor carrera de hoy de alguien (para el duelo por link)
--   · ✅ retos nuevos: 'rebase' (rebasa a 5) y 'mini' (15 latas en el minijuego), +15 min cada uno, una vez al día
--   · 🏅 insignias que salen en la ficha (lgv_badges / lgv_badge_add)
--   · 🏁 casco de carreras, 🏁 estela a cuadros y 🐕‍🦺 jefecito en PERSONALIZA

-- ⚔️ the best run of today of one player
create or replace function public.lgv_race_ghost(p_user text)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select jsonb_build_object('u', username, 'd', dist, 'g', ghost) from race_runs
    where day = private.lgv_today() and username = lower(btrim(p_user, '@ '))), '{}'::jsonb)
$$;

-- ✅ retos del día (now also 'rebase' and 'mini'; 'mini' does not need a race today)
create or replace function public.lgv_reto_claim(p_token uuid, p_k text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u text := lower(private.lgv_token_user(p_token)); b numeric; n int;
begin
  if u is null then return jsonb_build_object('error', 'Verifica tu @ primero'); end if;
  if p_k not in ('limpio', 'combo', 'meta', 'rebase', 'mini') then return jsonb_build_object('error', 'Reto no válido'); end if;
  if p_k <> 'mini' then
    select dist into b from race_runs where day = private.lgv_today() and username = u;
    if b is null then return jsonb_build_object('error', 'Primero corre la carrera de hoy'); end if;
    if p_k = 'meta' and b < 800 then return jsonb_build_object('error', 'Aún no llegas a 800 m'); end if;
  end if;
  insert into bonuses (username, kind, ref, hours, ts) values (u, 'reto', private.lgv_today()::text || ':' || p_k, 0.25, now()) on conflict do nothing;
  get diagnostics n = row_count;
  return jsonb_build_object('ok', true, 'new', n > 0);
end $$;

-- 🏅 insignias
create table if not exists public.player_badges (
  username text not null, code text not null, ts timestamptz not null default now(), primary key (username, code));
alter table public.player_badges enable row level security;

create or replace function public.lgv_badge_add(p_token uuid, p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u text := lower(private.lgv_token_user(p_token));
begin
  if u is null then raise exception 'Verifica tu @ primero'; end if;
  if p_code not in ('jefe', 'racha7', 'duelo', 'circuitos', 'rebase50', 'mini') then raise exception 'Insignia no válida'; end if;
  insert into player_badges (username, code) values (u, p_code) on conflict do nothing;
  return jsonb_build_object('ok', true);
end $$;

-- everybody's badges: { "user": ["jefe", "idea", ...] }  ('idea' = one of your ideas is in the game, 'torneo' = registered in the tournament)
create or replace function public.lgv_badges()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(username, codes), '{}'::jsonb) from (
    select username, jsonb_agg(distinct code) as codes from (
      select username, code from player_badges
      union all select lower(username), 'idea' from ideas where status = 'hecha'
      union all select lower(username), 'torneo' from torneo_inscritos
    ) x group by username) y
$$;

-- 🏁 PERSONALIZA: the same rules as paquete 7, plus 'casco', 'cuadros' and 'jefecito' (they unlock playing the race)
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
     or hat not in ('auto', 'nada', 'gorra', 'cinta', 'sombrero', 'aureola', 'corona', 'casco')
     or tr not in ('nada', 'chispas', 'fuego', 'arcoiris', 'estrellas', 'cuadros')
     or pt not in ('nada', 'pollito', 'perro', 'gato', 'dragon', 'conejo', 'pato', 'zorro', 'tortuga', 'delfin', 'robot', 'unicornio', 'jefecito')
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
  if (hat = 'casco' or tr = 'cuadros' or pt = 'jefecito') and not exists (select 1 from race_runs where username = u) then
    raise exception 'Aún no lo desbloqueas: juega la Carrera del Día'; end if;
  lk := jsonb_build_object('s', sh, 'c', hd, 'h', hat, 't', tr, 'f', fl, 'p', pt, 'r', rp, 'z', zp);
  insert into players (username, verified_at, look) values (u, now(), lk) on conflict (username) do update set look = excluded.look;
  return jsonb_build_object('ok', true, 'look', lk);
end $$;

do $$
declare f text;
begin
  foreach f in array array['lgv_race_ghost(text)', 'lgv_reto_claim(uuid, text)', 'lgv_badge_add(uuid, text)', 'lgv_badges()', 'lgv_set_look(uuid, jsonb)'] loop
    execute 'revoke all on function public.' || f || ' from public';
    execute 'grant execute on function public.' || f || ' to anon, authenticated';
  end loop;
end $$;
