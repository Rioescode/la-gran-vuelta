-- La Gran Vuelta · PAQUETE 18: ideas del buzón (2026-12-09)
--   ⚡ 5 tramos turbo al día (antes 3; la noche del Fantasma siguen siendo 6)        idea de @fer.riv.roj4s
--   🏁 premio por rebasar: hasta 6 al día (antes 3) = 1 hora de premio               idea de @itzae_013
--   🦔 reto 'salto' (minijuego SALTA ERIZOS, llegar a 400 m = +15 min, 1 vez al día)  idea de @luisferng1
-- Se pega una vez en Supabase → SQL Editor → Run.

create or replace function public.lgv_tramo_start(p_token uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  u text := lower(private.lgv_token_user(p_token));
  n int; tid uuid; lim int := case when private.lgv_noche() then 6 else 5 end;
begin
  if u is null then raise exception 'Verifica tu @ primero'; end if;
  perform pg_advisory_xact_lock(hashtext('lgv_tramo_' || u));
  n := (select count(*) from tramos where username = u and day = private.lgv_today());
  if n >= lim then raise exception 'Ya jugaste tus % tramos de hoy. Mañana hay más', lim; end if;
  insert into tramos (username) values (u) returning id into tid;
  return jsonb_build_object('ok', true, 'id', tid, 'left', lim - 1 - n);
end $$;

create or replace function public.lgv_energy(p_token uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  u text := lower(private.lgv_token_user(p_token));
begin
  if u is null then return jsonb_build_object('ok', false); end if;
  return jsonb_build_object('ok', true,
    'cans', (select count(*) from energy_cans where username = u) - (select count(*) from energy_boosts where username = u and kind = 'lata'),
    'cans_today', (select count(*) from energy_cans where username = u and day = private.lgv_today()),
    'tramos_today', (select count(*) from tramos where username = u and day = private.lgv_today()),
    'tramos_max', case when private.lgv_noche() then 6 else 5 end,
    'noche', private.lgv_noche(),
    'boost_end', (select extract(epoch from max(end_ts)) from energy_boosts where username = u and end_ts > now()));
end $$;

create or replace function public.lgv_rebase_bonus(s text, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare x jsonb; u text; who text; got jsonb := '[]'::jsonb;
begin perform private.lgv_bot_ok(s);
  for x in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) loop
    u := lower(x->>0); who := lower(x->>1);
    if u !~ '^[a-z0-9._]{1,30}$' or who is null then continue; end if;
    if (select count(*) from rebase_log where username = u and day = private.lgv_today()) >= 6 then continue; end if;
    insert into rebase_log (username, passed) values (u, who);
    perform private.lgv_add_boost(u, 'rebase', 10);
    got := got || jsonb_build_array(jsonb_build_array(u, who));
  end loop;
  return got;
end $$;

create or replace function public.lgv_reto_claim(p_token uuid, p_k text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u text := lower(private.lgv_token_user(p_token)); b numeric; n int;
begin
  if u is null then return jsonb_build_object('error', 'Verifica tu @ primero'); end if;
  if p_k not in ('limpio', 'combo', 'meta', 'rebase', 'mini', 'salto') then return jsonb_build_object('error', 'Reto no válido'); end if;
  if p_k not in ('mini', 'salto') then
    select dist into b from race_runs where day = private.lgv_today() and username = u;
    if b is null then return jsonb_build_object('error', 'Primero corre la carrera de hoy'); end if;
    if p_k = 'meta' and b < 800 then return jsonb_build_object('error', 'Aún no llegas a 800 m'); end if;
  end if;
  insert into bonuses (username, kind, ref, hours, ts) values (u, 'reto', private.lgv_today()::text || ':' || p_k, 0.25, now()) on conflict do nothing;
  get diagnostics n = row_count;
  return jsonb_build_object('ok', true, 'new', n > 0);
end $$;

-- 🏅 insignia 🦔 'salto' (1.000 m en SALTA ERIZOS) la puede pedir el jugador; 🐛 'bug' NO: solo la da el creador a mano
create or replace function public.lgv_badge_add(p_token uuid, p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u text := lower(private.lgv_token_user(p_token));
begin
  if u is null then raise exception 'Verifica tu @ primero'; end if;
  if p_code not in ('jefe', 'racha7', 'duelo', 'circuitos', 'rebase50', 'mini', 'salto') then raise exception 'Insignia no válida'; end if;
  insert into player_badges (username, code) values (u, p_code) on conflict do nothing;
  return jsonb_build_object('ok', true);
end $$;

-- 🐛 @brunooo_perey encontró el error del link personal (2026-12-09)
insert into player_badges (username, code) values ('brunooo_perey', 'bug') on conflict do nothing;
