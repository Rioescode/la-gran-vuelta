-- La Gran Vuelta · paquete 1: 🏁 bonus al rebasar, 🔥 hora turbo, 🎯 misiones del día, 🌎 país de cada corredor.
-- Necesita antes energizantes.sql, juego_diario.sql y tramo_fantasma.sql.
-- Se pega una vez en Supabase → SQL Editor → Run. Se puede volver a correr sin romper nada.

alter table public.energy_boosts drop constraint if exists energy_boosts_kind_check;
alter table public.energy_boosts add constraint energy_boosts_kind_check
  check (kind in ('lata', 'tramo', 'animo', 'reto', 'ruleta', 'oro', 'rebase', 'mision'));
alter table public.rewards drop constraint if exists rewards_kind_check;
alter table public.rewards add constraint rewards_kind_check check (kind in ('reto', 'ruleta', 'oro', 'mision'));

-- 🏁 cada bonus al rebasar (máximo 3 al día por corredor)
create table if not exists public.rebase_log (
  id bigserial primary key, username text not null, passed text not null,
  day date not null default ((now() at time zone 'America/Mexico_City')::date), ts timestamptz not null default now());
create index if not exists rebase_log_user on public.rebase_log (username, day);
alter table public.rebase_log enable row level security;

-- el bot manda [[@, a quién rebasó], …]; devuelve a quién se le dio el premio
create or replace function public.lgv_rebase_bonus(s text, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare x jsonb; u text; who text; got jsonb := '[]'::jsonb;
begin perform private.lgv_bot_ok(s);
  for x in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) loop
    u := lower(x->>0); who := lower(x->>1);
    if u !~ '^[a-z0-9._]{1,30}$' or who is null then continue; end if;
    if (select count(*) from rebase_log where username = u and day = private.lgv_today()) >= 3 then continue; end if;
    insert into rebase_log (username, passed) values (u, who);
    perform private.lgv_add_boost(u, 'rebase', 10);
    got := got || jsonb_build_array(jsonb_build_array(u, who));
  end loop;
  return got;
end $$;

-- el bot necesita saber qué rato es de rebase (va a 45 km/h, los demás a 60)
create or replace function public.lgv_energy_export(s text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from private.config where key = 'ingest_secret' and value = s) then
    raise exception 'no autorizado';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_array(username, extract(epoch from start_ts)::bigint, extract(epoch from end_ts)::bigint, kind) order by start_ts)
                   from energy_boosts), '[]'::jsonb);
end $$;

-- tus premios por rebasar de las últimas 24 h (para avisarte en la página)
create or replace function public.lgv_my_rebases(p_token uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select jsonb_agg(jsonb_build_array(id, passed, extract(epoch from ts)::bigint) order by ts desc)
    from rebase_log where username = lower(private.lgv_token_user(p_token)) and ts > now() - interval '24 hours'), '[]'::jsonb)
$$;

-- 🔥 hora turbo (8 a 9 pm, hora de CDMX): el tramo turbo también paga doble (hasta 60 min)
create or replace function public.lgv_tramo_end(p_token uuid, p_id uuid, p_minutes int, p_cans int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  u text := lower(private.lgv_token_user(p_token));
  tr tramos; m int; c int; held int; today int; t0 timestamptz; ht boolean;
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
  ht := extract(hour from (tr.started at time zone 'America/Mexico_City')) = 20;
  m := least(30, greatest(0, coalesce(p_minutes, 0))) * (case when ht then 2 else 1 end);
  today := (select count(*) from energy_cans where username = u and day = private.lgv_today());
  held  := (select count(*) from energy_cans where username = u) - (select count(*) from energy_boosts where username = u and kind = 'lata');
  c := greatest(0, least(coalesce(p_cans, 0), 3, 3 - today, 3 - held));
  insert into energy_cans (username, source) select u, 'tramo' from generate_series(1, c);
  t0 := greatest(now(), coalesce((select max(end_ts) from energy_boosts where username = u), now()));
  if m > 0 then
    insert into energy_boosts (username, kind, start_ts, end_ts) values (u, 'tramo', t0, t0 + make_interval(mins => m));
  end if;
  update tramos set finished = now(), minutes = m, cans = c where id = tr.id;
  return jsonb_build_object('ok', true, 'minutes', m, 'cans', c, 'hora_turbo', ht, 'start', extract(epoch from t0), 'end', extract(epoch from t0 + make_interval(mins => m)));
end $$;

-- 🎯 misiones del día: anima a 2, juega 1 tramo, comparte tu tarjeta → 🔥 1 hora a 60 km/h
create table if not exists public.mission_share (
  username text not null, day date not null default ((now() at time zone 'America/Mexico_City')::date), primary key (username, day));
alter table public.mission_share enable row level security;
create or replace function public.lgv_mission_share(p_token uuid)
returns void language plpgsql security definer set search_path = public as $$
declare u text := lower(private.lgv_token_user(p_token));
begin if u is null then return; end if;
  insert into mission_share (username) values (u) on conflict do nothing;
end $$;
create or replace function public.lgv_missions(p_token uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  with me as (select lower(private.lgv_token_user(p_token)) as u)
  select jsonb_build_object(
    'cheers', (select count(*) from cheers, me where from_user = me.u and day = private.lgv_today()),
    'tramos', (select count(*) from tramos, me where username = me.u and day = private.lgv_today() and finished is not null),
    'shared', exists (select 1 from mission_share, me where username = me.u and day = private.lgv_today()),
    'claimed', exists (select 1 from rewards, me where username = me.u and day = private.lgv_today() and kind = 'mision'))
$$;
create or replace function public.lgv_mission_claim(p_token uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u text := lower(private.lgv_token_user(p_token)); st jsonb; e timestamptz;
begin
  if u is null then raise exception 'Verifica tu @ primero'; end if;
  perform pg_advisory_xact_lock(hashtext('lgv_mision_' || u));
  st := public.lgv_missions(p_token);
  if (st->>'claimed')::boolean then raise exception 'Ya cobraste las misiones de hoy'; end if;
  if (st->>'cheers')::int < 2 or (st->>'tramos')::int < 1 or not (st->>'shared')::boolean then raise exception 'Te faltan misiones'; end if;
  insert into rewards (username, kind, ref, prize, minutes) values (u, 'mision', '', '1 hora', 60);
  e := private.lgv_add_boost(u, 'mision', 60);
  return jsonb_build_object('ok', true, 'minutes', 60, 'end', extract(epoch from e));
end $$;

-- 🌎 el país de cada corredor (lo elige al entrar; sirve para la tabla de países y su bandera)
alter table public.players add column if not exists country text;
create or replace function public.lgv_set_country(p_token uuid, p_cc text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u text := lower(private.lgv_token_user(p_token));
begin
  if u is null then raise exception 'Verifica tu @ primero'; end if;
  if p_cc !~ '^[A-Z]{2}$' then raise exception 'País no válido'; end if;
  insert into players (username, verified_at, country) values (u, now(), p_cc)
    on conflict (username) do update set country = excluded.country;
  return jsonb_build_object('ok', true, 'country', p_cc);
end $$;
create or replace function public.lgv_countries()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select jsonb_object_agg(username, country) from players where country is not null), '{}'::jsonb)
$$;

do $$ declare f text; begin
  foreach f in array array['lgv_rebase_bonus(text, jsonb)', 'lgv_energy_export(text)', 'lgv_my_rebases(uuid)',
    'lgv_tramo_end(uuid, uuid, integer, integer)', 'lgv_mission_share(uuid)', 'lgv_missions(uuid)', 'lgv_mission_claim(uuid)',
    'lgv_set_country(uuid, text)', 'lgv_countries()'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
end $$;
