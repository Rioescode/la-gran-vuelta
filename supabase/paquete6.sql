-- La Gran Vuelta · paquete 6: 🐾 mascotas, 🎁 caja sorpresa, 🎯 rival de la semana, 🗳️ votación del evento y 💬 mensajes en la pista.
-- Necesita energizantes.sql, juego_diario.sql, paquete1.sql, paquete2.sql y paquete4.sql antes.
-- Se pega una vez en Supabase → SQL Editor → Run. Se puede volver a correr.
--
-- Reglas (las pone el servidor):
--   🐾 Mascota: una más en tu look ('p'): nada, pollito, perro, gato, dragon (el juego las desbloquea con horas corriendo).
--   🎁 Caja sorpresa: cuando comentas de nuevo el juego te deja abrir una caja. Máximo 3 al día:
--      15 min, 30 min o 1 hora a 60 km/h, una lata, o nada.
--   🎯 Rival: si la semana pasada le ganaste a tu rival, reclamas 1 hora a 60 km/h (una vez por semana).
--   🗳️ Votación: un voto por persona y semana entre 'lluvia' (lluvia de turbos), 'noche' (carrera nocturna) y 'corta' (ruta corta).
--   💬 Mensaje en la pista: uno por persona (el nuevo reemplaza al anterior), de 2 a 28 letras, dura 7 días.

alter table public.energy_boosts drop constraint if exists energy_boosts_kind_check;
alter table public.energy_boosts add constraint energy_boosts_kind_check
  check (kind in ('lata', 'tramo', 'animo', 'reto', 'ruleta', 'oro', 'rebase', 'mision', 'caja', 'rival'));
alter table public.rewards drop constraint if exists rewards_kind_check;
alter table public.rewards add constraint rewards_kind_check check (kind in ('reto', 'ruleta', 'oro', 'mision', 'racha', 'caja', 'rival'));

create table if not exists public.week_votes (
  week date not null, username text not null, opt text not null check (opt in ('lluvia', 'noche', 'corta')),
  ts timestamptz not null default now(), primary key (week, username));
create table if not exists public.track_msgs (
  username text primary key, km numeric not null, text text not null, ts timestamptz not null default now());
alter table public.week_votes enable row level security;
alter table public.track_msgs enable row level security;

-- the Monday (CDMX) of this week
create or replace function private.lgv_week() returns date language sql stable as $$
  select (date_trunc('week', (now() at time zone 'America/Mexico_City')))::date $$;
revoke all on function private.lgv_week() from public, anon, authenticated;

-- 🐾 the look now also keeps the pet
create or replace function public.lgv_set_look(p_token uuid, p_look jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  u text := lower(private.lgv_token_user(p_token));
  sh text := coalesce(p_look->>'s', 'auto'); hat text := coalesce(p_look->>'h', 'auto'); tr text := coalesce(p_look->>'t', 'nada');
  fl boolean := coalesce((p_look->>'f')::boolean, false); hd text := coalesce(p_look->>'c', 'auto'); pt text := coalesce(p_look->>'p', 'nada'); c int; lk jsonb;
begin
  if u is null then raise exception 'Verifica tu @ primero'; end if;
  if sh not in ('auto', 'rojo', 'azul', 'verde', 'morado', 'naranja', 'rosa', 'negro', 'oro')
     or hat not in ('auto', 'nada', 'gorra', 'cinta', 'sombrero', 'aureola', 'corona')
     or tr not in ('nada', 'chispas', 'fuego', 'arcoiris', 'estrellas')
     or pt not in ('nada', 'pollito', 'perro', 'gato', 'dragon')
     or hd not in ('auto', 'sorpresa', 'gato', 'perro', 'rana', 'panda', 'robot', 'zorro', 'alien', 'calabaza', 'calavera', 'unicornio', 'dragon') then
    raise exception 'Esa opción no existe'; end if;
  c := (select count(*) from energy_cans where username = u);
  if (sh in ('morado', 'naranja') and c < 3) or (sh in ('rosa', 'negro') and c < 10) or (hat = 'cinta' and c < 3)
     or (tr = 'chispas' and c < 5) or (tr = 'arcoiris' and c < 15) then
    raise exception 'Aún no lo desbloqueas: junta más latas'; end if;
  lk := jsonb_build_object('s', sh, 'c', hd, 'h', hat, 't', tr, 'f', fl, 'p', pt);
  insert into players (username, verified_at, look) values (u, now(), lk) on conflict (username) do update set look = excluded.look;
  return jsonb_build_object('ok', true, 'look', lk);
end $$;

-- 🎁 open a surprise box (the game offers one after each new comment; at most 3 a day)
create or replace function public.lgv_box(p_token uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u text := lower(private.lgv_token_user(p_token)); r float := random(); prize text; m int := 0; n int; held int; e timestamptz;
begin
  if u is null then raise exception 'Verifica tu @ primero'; end if;
  perform pg_advisory_xact_lock(hashtext('lgv_box_' || u));
  n := (select count(*) from rewards where username = u and day = private.lgv_today() and kind = 'caja');
  if n >= 3 then raise exception 'Ya abriste 3 cajas hoy. Mañana hay más'; end if;
  if r < 0.20 then prize := 'nada';
  elsif r < 0.55 then prize := '15 min'; m := 15;
  elsif r < 0.75 then prize := '30 min'; m := 30;
  elsif r < 0.85 then prize := '1 hora'; m := 60;
  else
    held := (select count(*) from energy_cans where username = u) - (select count(*) from energy_boosts where username = u and kind = 'lata');
    if held >= 3 then prize := '30 min'; m := 30; else prize := 'lata'; insert into energy_cans (username, source) values (u, 'regalo'); end if;
  end if;
  insert into rewards (username, kind, ref, prize, minutes) values (u, 'caja', (n + 1)::text, prize, m);
  if m > 0 then e := private.lgv_add_boost(u, 'caja', m); end if;
  return jsonb_build_object('ok', true, 'prize', prize, 'minutes', m, 'left', 2 - n);
end $$;

-- 🎯 last week you beat your rival: 1 hour at 60 km/h, once per week
create or replace function public.lgv_rival_claim(p_token uuid, p_rival text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u text := lower(private.lgv_token_user(p_token)); wk text := (private.lgv_week() - 7)::text; e timestamptz;
begin
  if u is null then raise exception 'Verifica tu @ primero'; end if;
  if exists (select 1 from rewards where username = u and kind = 'rival' and ref = wk) then raise exception 'Ya reclamaste el premio de esa semana'; end if;
  insert into rewards (username, kind, ref, prize, minutes) values (u, 'rival', wk, left(coalesce(p_rival, ''), 40), 60);
  e := private.lgv_add_boost(u, 'rival', 60);
  return jsonb_build_object('ok', true, 'end', extract(epoch from e));
end $$;

-- 🗳️ vote for next Sunday's event
create or replace function public.lgv_vote_event(p_token uuid, p_opt text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u text := lower(private.lgv_token_user(p_token));
begin
  if u is null then raise exception 'Verifica tu @ primero'; end if;
  if p_opt not in ('lluvia', 'noche', 'corta') then raise exception 'Esa opción no existe'; end if;
  insert into week_votes (week, username, opt) values (private.lgv_week(), u, p_opt)
    on conflict (week, username) do update set opt = excluded.opt, ts = now();
  return public.lgv_event_votes(p_token);
end $$;
create or replace function public.lgv_event_votes(p_token uuid default null)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('week', private.lgv_week(),
    'votes', coalesce((select jsonb_object_agg(opt, n) from (select opt, count(*) n from week_votes where week = private.lgv_week() group by opt) x), '{}'::jsonb),
    'last', (select opt from week_votes where week = private.lgv_week() - 7 group by opt order by count(*) desc, opt limit 1),
    'mine', (select opt from week_votes where week = private.lgv_week() and username = lower(private.lgv_token_user(p_token))))
$$;

-- 💬 paint a short message on the track where your runner is
create or replace function public.lgv_msg_set(p_token uuid, p_km numeric, p_text text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u text := lower(private.lgv_token_user(p_token)); t text := btrim(regexp_replace(coalesce(p_text, ''), '\s+', ' ', 'g'));
begin
  if u is null then raise exception 'Verifica tu @ primero'; end if;
  if char_length(t) < 2 or char_length(t) > 28 then raise exception 'El mensaje va de 2 a 28 letras'; end if;
  if t ~* '(https?:|www\.|\.com|puta|puto|pendej|verga|mierda|culo|chinga|marica|zorra|idiota|estupid)' then raise exception 'Ese mensaje no se puede poner'; end if;
  if p_km is null or p_km < 0 or p_km > 1e7 then raise exception 'Lugar no válido'; end if;
  insert into track_msgs (username, km, text) values (u, p_km, t) on conflict (username) do update set km = excluded.km, text = excluded.text, ts = now();
  return jsonb_build_object('ok', true);
end $$;
create or replace function public.lgv_msgs()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('u', username, 'km', km, 't', text) order by ts desc), '[]'::jsonb)
  from (select * from track_msgs where ts > now() - interval '7 days' order by ts desc limit 300) m
$$;
-- (para quitar un mensaje: select public.lgv_msg_del('TU_SECRETO_DEL_BOT', 'usuario');)
create or replace function public.lgv_msg_del(s text, p_user text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not private.lgv_bot_ok(s) then raise exception 'no'; end if;
  delete from track_msgs where username = lower(p_user);
  return jsonb_build_object('ok', true);
end $$;

do $$ declare f text; begin
  foreach f in array array['lgv_set_look(uuid, jsonb)', 'lgv_box(uuid)', 'lgv_rival_claim(uuid, text)', 'lgv_vote_event(uuid, text)',
    'lgv_event_votes(uuid)', 'lgv_msg_set(uuid, numeric, text)', 'lgv_msgs()', 'lgv_msg_del(text, text)'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
end $$;
