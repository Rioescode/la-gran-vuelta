-- La Gran Vuelta · ⚡ TRAMO TURBO y latas energizantes.
-- Se pega una vez en Supabase → SQL Editor → Run. Se puede volver a correr sin romper nada.
--
-- Reglas (las pone el servidor, así nadie gana de más aunque haga trampa en su navegador):
--   Solo jugadores verificados (su token del navegador). Días en hora de la Ciudad de México.
--   ⚡ Lata: 30 minutos a 60 km/h (en vez de 40). No gasta horas, pero solo sirve si tiene horas en el tanque.
--     Máximo 3 latas ganadas al día y máximo 3 guardadas. Entre dos latas recogidas en la pista: 3 minutos.
--     No se puede tomar una lata si ya va energizado.
--   🏃 Tramo turbo (minijuego de 45 s): máximo 3 al día. El premio es de 0 a 30 minutos a 60 km/h; si ya iba
--     energizado, empieza cuando se acabe lo que tenía (nunca dos a la vez). Un tramo que dura menos de 40 s no cuenta.
--   El 🚀 SPRINT manda: si está activo va a 120 km/h. El 🔥 TURBO de likes (80 km/h) también gana a los 60.
--   El bot (ig_sync.py) lee los ratos energizados con lgv_energy_export(s) cada 10 minutos y los aplica a los km.

create table if not exists public.energy_cans (       -- latas ganadas
  id        bigserial   primary key,
  username  text        not null,
  ts        timestamptz not null default now(),
  day       date        not null default ((now() at time zone 'America/Mexico_City')::date),
  source    text        not null default 'pista' check (source in ('pista', 'tramo', 'regalo'))
);
create table if not exists public.energy_boosts (     -- ratos a 60 km/h
  id        bigserial   primary key,
  username  text        not null,
  kind      text        not null check (kind in ('lata', 'tramo')),
  start_ts  timestamptz not null,
  end_ts    timestamptz not null
);
create table if not exists public.tramos (            -- cada partida del minijuego
  id        uuid        primary key default gen_random_uuid(),
  username  text        not null,
  started   timestamptz not null default now(),
  day       date        not null default ((now() at time zone 'America/Mexico_City')::date),
  finished  timestamptz,
  minutes   int,
  cans      int
);
create index if not exists energy_cans_user on public.energy_cans (username, day);
create index if not exists energy_boosts_user on public.energy_boosts (username, end_ts);
create index if not exists tramos_user on public.tramos (username, day);
alter table public.energy_cans   enable row level security;
alter table public.energy_boosts enable row level security;
alter table public.tramos        enable row level security;

create schema if not exists private;
create or replace function private.lgv_token_user(p_token uuid) returns text
language sql stable security definer set search_path = public as $$
  select username from claims where id = p_token and status = 'verified'
$$;
revoke all on function private.lgv_token_user(uuid) from public, anon, authenticated;

create or replace function private.lgv_today() returns date language sql stable as $$
  select (now() at time zone 'America/Mexico_City')::date
$$;

-- lo que tiene el jugador: latas guardadas, latas y tramos de hoy, hasta cuándo va energizado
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
    'boost_end', (select extract(epoch from max(end_ts)) from energy_boosts where username = u and end_ts > now()));
end $$;

-- recoger una lata que apareció en la pista mientras veía a su corredor
create or replace function public.lgv_can_grab(p_token uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  u text := lower(private.lgv_token_user(p_token));
  held int; today int;
begin
  if u is null then raise exception 'Verifica tu @ primero'; end if;
  perform pg_advisory_xact_lock(hashtext('lgv_can_' || u));
  today := (select count(*) from energy_cans where username = u and day = private.lgv_today());
  held  := (select count(*) from energy_cans where username = u) - (select count(*) from energy_boosts where username = u and kind = 'lata');
  if today >= 3 then raise exception 'Ya juntaste tus 3 latas de hoy. Mañana hay más'; end if;
  if held >= 3 then raise exception 'Ya tienes 3 latas guardadas. Tómate una para juntar más'; end if;
  if exists (select 1 from energy_cans where username = u and source = 'pista' and ts > now() - interval '3 minutes') then
    raise exception 'Espera un poquito para la siguiente lata';
  end if;
  insert into energy_cans (username, source) values (u, 'pista');
  return jsonb_build_object('ok', true, 'cans', held + 1, 'cans_today', today + 1);
end $$;

-- tomarse una lata: 30 minutos a 60 km/h desde ahora
create or replace function public.lgv_can_use(p_token uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  u text := lower(private.lgv_token_user(p_token));
  held int; t0 timestamptz := now();
begin
  if u is null then raise exception 'Verifica tu @ primero'; end if;
  perform pg_advisory_xact_lock(hashtext('lgv_can_' || u));
  held := (select count(*) from energy_cans where username = u) - (select count(*) from energy_boosts where username = u and kind = 'lata');
  if held <= 0 then raise exception 'No tienes latas guardadas'; end if;
  if exists (select 1 from energy_boosts where username = u and end_ts > t0) then
    raise exception 'Ya vas energizado. Tómatela cuando se acabe';
  end if;
  insert into energy_boosts (username, kind, start_ts, end_ts) values (u, 'lata', t0, t0 + interval '30 minutes');
  return jsonb_build_object('ok', true, 'start', extract(epoch from t0), 'end', extract(epoch from t0 + interval '30 minutes'), 'cans', held - 1);
end $$;

-- empezar un tramo turbo (máximo 3 al día)
create or replace function public.lgv_tramo_start(p_token uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  u text := lower(private.lgv_token_user(p_token));
  n int; tid uuid;
begin
  if u is null then raise exception 'Verifica tu @ primero'; end if;
  perform pg_advisory_xact_lock(hashtext('lgv_tramo_' || u));
  n := (select count(*) from tramos where username = u and day = private.lgv_today());
  if n >= 3 then raise exception 'Ya jugaste tus 3 tramos de hoy. Mañana hay más'; end if;
  insert into tramos (username) values (u) returning id into tid;
  return jsonb_build_object('ok', true, 'id', tid, 'left', 2 - n);
end $$;

-- terminar el tramo: el servidor pone los topes (30 min, latas de hoy, latas guardadas)
create or replace function public.lgv_tramo_end(p_token uuid, p_id uuid, p_minutes int, p_cans int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  u text := lower(private.lgv_token_user(p_token));
  tr tramos; m int; c int; held int; today int; t0 timestamptz;
begin
  if u is null then raise exception 'Verifica tu @ primero'; end if;
  perform pg_advisory_xact_lock(hashtext('lgv_can_' || u));
  select * into tr from tramos where id = p_id and username = u for update;
  if tr.id is null then raise exception 'Ese tramo no existe'; end if;
  if tr.finished is not null then raise exception 'Ese tramo ya se cobró'; end if;
  if now() - tr.started < interval '40 seconds' then raise exception 'El tramo dura 45 segundos'; end if;
  if now() - tr.started > interval '15 minutes' then
    update tramos set finished = now(), minutes = 0, cans = 0 where id = tr.id;
    raise exception 'Ese tramo ya caducó';
  end if;
  m := least(30, greatest(0, coalesce(p_minutes, 0)));
  today := (select count(*) from energy_cans where username = u and day = private.lgv_today());
  held  := (select count(*) from energy_cans where username = u) - (select count(*) from energy_boosts where username = u and kind = 'lata');
  c := greatest(0, least(coalesce(p_cans, 0), 3, 3 - today, 3 - held));
  insert into energy_cans (username, source) select u, 'tramo' from generate_series(1, c);
  t0 := greatest(now(), coalesce((select max(end_ts) from energy_boosts where username = u), now()));   -- never two at once
  if m > 0 then
    insert into energy_boosts (username, kind, start_ts, end_ts) values (u, 'tramo', t0, t0 + make_interval(mins => m));
  end if;
  update tramos set finished = now(), minutes = m, cans = c where id = tr.id;
  return jsonb_build_object('ok', true, 'minutes', m, 'cans', c, 'start', extract(epoch from t0), 'end', extract(epoch from t0 + make_interval(mins => m)));
end $$;

-- para el bot: todos los ratos energizados [[@, inicio, fin]] (epoch)
create or replace function public.lgv_energy_export(s text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from private.config where key = 'ingest_secret' and value = s) then
    raise exception 'no autorizado';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_array(username, extract(epoch from start_ts)::bigint, extract(epoch from end_ts)::bigint) order by start_ts)
                   from energy_boosts), '[]'::jsonb);
end $$;

revoke all on function public.lgv_energy(uuid)                     from public;
revoke all on function public.lgv_can_grab(uuid)                   from public;
revoke all on function public.lgv_can_use(uuid)                    from public;
revoke all on function public.lgv_tramo_start(uuid)                from public;
revoke all on function public.lgv_tramo_end(uuid, uuid, int, int)  from public;
revoke all on function public.lgv_energy_export(text)              from public;
grant execute on function public.lgv_energy(uuid)                    to anon, authenticated;
grant execute on function public.lgv_can_grab(uuid)                  to anon, authenticated;
grant execute on function public.lgv_can_use(uuid)                   to anon, authenticated;
grant execute on function public.lgv_tramo_start(uuid)               to anon, authenticated;
grant execute on function public.lgv_tramo_end(uuid, uuid, int, int) to anon, authenticated;
grant execute on function public.lgv_energy_export(text)             to anon, authenticated;
