-- La Gran Vuelta · 👏 animar, 🎯 retos del día, 🎡 ruleta, 🥇 lata dorada (racha de 7), 🏆 top del día,
-- 🔔 notificaciones push y 💬 DM automático a quien comenta CORRO.
-- Necesita energizantes.sql antes. Se pega una vez en Supabase → SQL Editor → Run. Se puede volver a correr.
--
-- Reglas (las pone el servidor):
--   👏 Animar: tocas 👏 en la ficha de otro corredor → él gana 5 min a 60 km/h y tú también 5 min; al dar los 10 del día
--      ganas 30 min extra. Máximo 10 al día,
--      1 vez por corredor al día, a ti no.
--   🎯 Retos del día (cada uno da 30 min a 60 km/h): ver tu corredor 3 minutos · animar a 2 personas · jugar 1 tramo turbo.
--   🎡 Ruleta: 1 giro al día → 15 min, 1 hora, una lata o "sin premio".
--   🥇 Racha: al llegar a 7 días seguidos de ⚡ energía diaria (y 14, 21…) ganas una lata dorada: 1 hora a 60 km/h.
--   Los ratos a 60 km/h nunca van dos a la vez: el nuevo empieza cuando se acaba el que tenías.

alter table public.energy_boosts drop constraint if exists energy_boosts_kind_check;
alter table public.energy_boosts add constraint energy_boosts_kind_check
  check (kind in ('lata', 'tramo', 'animo', 'reto', 'ruleta', 'oro'));

create table if not exists public.cheers (
  id bigserial primary key, from_user text not null, to_user text not null,
  ts timestamptz not null default now(), day date not null default ((now() at time zone 'America/Mexico_City')::date),
  unique (from_user, to_user, day));
create index if not exists cheers_to on public.cheers (to_user, day);
create table if not exists public.rewards (
  id bigserial primary key, username text not null, day date not null default ((now() at time zone 'America/Mexico_City')::date),
  kind text not null check (kind in ('reto', 'ruleta', 'oro')), ref text not null default '', prize text, minutes int,
  ts timestamptz not null default now(), unique (username, day, kind, ref));
create table if not exists public.push_subs (
  endpoint text primary key, username text not null, sub jsonb not null, ts timestamptz not null default now());
create table if not exists public.dm_sent (
  username text primary key, comment_id text, ts timestamptz not null default now());
alter table public.cheers    enable row level security;
alter table public.rewards   enable row level security;
alter table public.push_subs enable row level security;
alter table public.dm_sent   enable row level security;

-- un rato a 60 km/h que empieza cuando se acaba el que ya tenía
create or replace function private.lgv_add_boost(u text, k text, mins int) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare t0 timestamptz;
begin
  perform pg_advisory_xact_lock(hashtext('lgv_can_' || u));
  t0 := greatest(now(), coalesce((select max(end_ts) from energy_boosts where username = u), now()));
  insert into energy_boosts (username, kind, start_ts, end_ts) values (u, k, t0, t0 + make_interval(mins => mins));
  return t0 + make_interval(mins => mins);
end $$;
revoke all on function private.lgv_add_boost(text, text, int) from public, anon, authenticated;

-- días seguidos con ⚡ energía diaria (hasta hoy o ayer)
create or replace function private.lgv_streak(u text) returns int
language sql stable security definer set search_path = public as $$
  with d as (select distinct (ts at time zone 'America/Mexico_City')::date as day from bonuses
             where lower(username) = u and kind = 'checkin'),
       g as (select day, day - (row_number() over (order by day))::int as grp from d)
  select coalesce((select count(*)::int from g where grp = (select grp from g order by day desc limit 1)
                   and (select max(day) from d) >= private.lgv_today() - 1), 0)
$$;
revoke all on function private.lgv_streak(text) from public, anon, authenticated;

-- 👏 animar a otro corredor
create or replace function public.lgv_cheer(p_token uuid, p_to text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  u text := lower(private.lgv_token_user(p_token));
  t text := lower(regexp_replace(trim(coalesce(p_to, '')), '^@+', ''));
  n int;
begin
  if u is null then raise exception 'Verifica tu @ primero'; end if;
  if t !~ '^[a-z0-9._]{1,30}$' then raise exception 'Ese corredor no existe'; end if;
  if t = u then raise exception 'A ti mismo no 😄 Anima a otro corredor'; end if;
  perform pg_advisory_xact_lock(hashtext('lgv_cheer_' || u));
  n := (select count(*) from cheers where from_user = u and day = private.lgv_today());
  if n >= 10 then raise exception 'Ya diste tus 10 ánimos de hoy. Mañana hay más'; end if;
  insert into cheers (from_user, to_user) values (u, t) on conflict do nothing;
  if not found then raise exception 'Ya animaste a @% hoy', t; end if;
  perform private.lgv_add_boost(t, 'animo', 5);
  perform private.lgv_add_boost(u, 'animo', 5);                     -- quien anima también gana 5 min
  if n + 1 = 10 then perform private.lgv_add_boost(u, 'animo', 30); end if;   -- y 30 min extra al dar los 10
  return jsonb_build_object('ok', true, 'left', 9 - n, 'given', n + 1, 'bonus', n + 1 = 10,
    'today', (select count(*) from cheers where to_user = t and day = private.lgv_today()),
    'total', (select count(*) from cheers where to_user = t));
end $$;

-- cuántos ánimos tiene un corredor (para su ficha)
create or replace function public.lgv_cheers(p_user text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('today', (select count(*) from cheers where to_user = lower(p_user) and day = private.lgv_today()),
                            'total', (select count(*) from cheers where to_user = lower(p_user)))
$$;

-- todo lo del día de un jugador; si llegó a 7, 14, 21… días de racha, le da su lata dorada
create or replace function public.lgv_daily(p_token uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  u text := lower(private.lgv_token_user(p_token));
  st int; gold boolean := false; d date := private.lgv_today();
begin
  if u is null then return jsonb_build_object('ok', false); end if;
  st := private.lgv_streak(u);
  if st >= 7 and st % 7 = 0 and exists (select 1 from bonuses where lower(username) = u and kind = 'checkin'
                                          and (ts at time zone 'America/Mexico_City')::date = d) then
    insert into rewards (username, kind, ref, prize, minutes) values (u, 'oro', st::text, 'lata dorada', 60) on conflict do nothing;
    if found then perform private.lgv_add_boost(u, 'oro', 60); gold := true; end if;
  end if;
  return jsonb_build_object('ok', true, 'streak', st, 'gold_now', gold,
    'cheers_given', (select count(*) from cheers where from_user = u and day = d),
    'cheered', coalesce((select jsonb_agg(to_user) from cheers where from_user = u and day = d), '[]'::jsonb),
    'tramos_done', (select count(*) from tramos where username = u and day = d and finished is not null),
    'retos', coalesce((select jsonb_agg(ref) from rewards where username = u and day = d and kind = 'reto'), '[]'::jsonb),
    'spin', (select prize from rewards where username = u and day = d and kind = 'ruleta'),
    'boost_end', (select extract(epoch from max(end_ts)) from energy_boosts where username = u and end_ts > now()));
end $$;

-- 🎯 cobrar un reto (ver = la web cuenta los 3 minutos; animar y tramo los revisa el servidor)
create or replace function public.lgv_reto(p_token uuid, p_reto text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  u text := lower(private.lgv_token_user(p_token)); d date := private.lgv_today(); e timestamptz;
begin
  if u is null then raise exception 'Verifica tu @ primero'; end if;
  if p_reto not in ('ver', 'animar', 'tramo') then raise exception 'Ese reto no existe'; end if;
  if p_reto = 'animar' and (select count(*) from cheers where from_user = u and day = d) < 2 then
    raise exception 'Te falta animar a 2 corredores'; end if;
  if p_reto = 'tramo' and not exists (select 1 from tramos where username = u and day = d and finished is not null) then
    raise exception 'Te falta jugar 1 tramo turbo'; end if;
  insert into rewards (username, kind, ref, prize, minutes) values (u, 'reto', p_reto, '30 min', 30) on conflict do nothing;
  if not found then raise exception 'Ese reto ya lo cobraste hoy'; end if;
  e := private.lgv_add_boost(u, 'reto', 30);
  return jsonb_build_object('ok', true, 'minutes', 30, 'end', extract(epoch from e));
end $$;

-- 🎡 la ruleta: 1 giro al día. El premio lo decide el servidor.
create or replace function public.lgv_spin(p_token uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  u text := lower(private.lgv_token_user(p_token)); r float := random(); prize text; m int := 0; held int; e timestamptz;
begin
  if u is null then raise exception 'Verifica tu @ primero'; end if;
  perform pg_advisory_xact_lock(hashtext('lgv_spin_' || u));
  if exists (select 1 from rewards where username = u and day = private.lgv_today() and kind = 'ruleta') then
    raise exception 'Ya giraste hoy. Mañana otra vez'; end if;
  if r < 0.30 then prize := 'nada';
  elsif r < 0.65 then prize := '15 min'; m := 15;
  elsif r < 0.75 then prize := '1 hora'; m := 60;
  else
    held := (select count(*) from energy_cans where username = u) - (select count(*) from energy_boosts where username = u and kind = 'lata');
    if held >= 3 then prize := '30 min'; m := 30;      -- (ya tenía 3 latas guardadas)
    else prize := 'lata'; insert into energy_cans (username, source) values (u, 'regalo'); end if;
  end if;
  insert into rewards (username, kind, ref, prize, minutes) values (u, 'ruleta', '', prize, m);
  if m > 0 then e := private.lgv_add_boost(u, 'ruleta', m); end if;
  return jsonb_build_object('ok', true, 'prize', prize, 'minutes', m, 'end', extract(epoch from e));
end $$;

-- 🏆 top del día: los mejores tramos turbo de hoy (el mejor de cada quien) y tu récord
create or replace function public.lgv_top_tramos(p_token uuid default null)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'top', coalesce((select jsonb_agg(jsonb_build_array(username, best) order by best desc, first) from (
        select username, max(minutes) as best, min(finished) as first from tramos
        where day = private.lgv_today() and finished is not null and minutes > 0
        group by username order by best desc, first limit 10) x), '[]'::jsonb),
    'mine_today', (select max(minutes) from tramos where username = lower(private.lgv_token_user(p_token)) and day = private.lgv_today()),
    'mine_best', (select max(minutes) from tramos where username = lower(private.lgv_token_user(p_token))))
$$;

-- 🔔 guardar el permiso de notificaciones de un jugador
create or replace function public.lgv_push_sub(p_token uuid, p_sub jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u text := lower(private.lgv_token_user(p_token));
begin
  if u is null then raise exception 'Verifica tu @ primero'; end if;
  if coalesce(p_sub->>'endpoint', '') !~ '^https://' then raise exception 'Permiso no válido'; end if;
  if (select count(*) from push_subs where username = u) >= 5 then
    delete from push_subs where endpoint = (select endpoint from push_subs where username = u order by ts limit 1); end if;
  insert into push_subs (endpoint, username, sub) values (p_sub->>'endpoint', u, p_sub)
    on conflict (endpoint) do update set username = excluded.username, sub = excluded.sub, ts = now();
  return jsonb_build_object('ok', true);
end $$;

-- ---- para el bot (con el secreto de ingest) ----
create or replace function private.lgv_bot_ok(s text) returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from private.config where key = 'ingest_secret' and value = s) then raise exception 'no autorizado'; end if;
end $$;
revoke all on function private.lgv_bot_ok(text) from public, anon, authenticated;

create or replace function public.lgv_push_export(s text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin perform private.lgv_bot_ok(s);
  return coalesce((select jsonb_agg(jsonb_build_array(username, sub)) from push_subs), '[]'::jsonb);
end $$;
create or replace function public.lgv_push_drop(s text, p_endpoint text)
returns void language plpgsql security definer set search_path = public as $$
begin perform private.lgv_bot_ok(s); delete from push_subs where endpoint = p_endpoint; end $$;

-- 💬 quién ya recibió el DM de bienvenida
create or replace function public.lgv_dm_list(s text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin perform private.lgv_bot_ok(s);
  return coalesce((select jsonb_agg(username) from dm_sent), '[]'::jsonb);
end $$;
-- el DM le llega solo a quien comentó, así que su link ya entra verificado: crea (o reusa) su llave
create or replace function public.lgv_dm_claim(s text, p_user text, p_comment text)
returns uuid language plpgsql security definer set search_path = public as $$
declare u text := lower(p_user); k uuid;
begin perform private.lgv_bot_ok(s);
  if u !~ '^[a-z0-9._]{1,30}$' then raise exception 'usuario no válido'; end if;
  select id into k from claims where username = u and status = 'verified' order by verified_at desc nulls last limit 1;
  if k is null then
    insert into claims (username, code, status, verified_at, comment_id)
      values (u, 'DM-' || upper(substr(md5(random()::text), 1, 8)), 'verified', now(), p_comment) returning id into k;
    insert into players (username, verified_at) values (u, now()) on conflict (username) do nothing;
  end if;
  return k;
end $$;
create or replace function public.lgv_dm_mark(s text, p_user text, p_comment text)
returns void language plpgsql security definer set search_path = public as $$
begin perform private.lgv_bot_ok(s);
  insert into dm_sent (username, comment_id) values (lower(p_user), p_comment) on conflict (username) do nothing;
end $$;

do $$ declare f text; begin
  foreach f in array array['lgv_cheer(uuid, text)', 'lgv_cheers(text)', 'lgv_daily(uuid)', 'lgv_reto(uuid, text)', 'lgv_spin(uuid)',
    'lgv_top_tramos(uuid)', 'lgv_push_sub(uuid, jsonb)', 'lgv_push_export(text)', 'lgv_push_drop(text, text)',
    'lgv_dm_list(text)', 'lgv_dm_claim(text, text, text)', 'lgv_dm_mark(text, text, text)'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
end $$;
