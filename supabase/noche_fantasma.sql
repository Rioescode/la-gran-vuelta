-- La Gran Vuelta · 👻 LA NOCHE DEL FANTASMA: poderes de escape (sábado 5 dic 2026, 8 a 10 pm hora de CDMX).
-- Se pega una vez en Supabase → SQL Editor → Run. Se puede volver a correr sin romper nada.
-- Solo cambian las cosas DENTRO de esa ventana; antes y después todo sigue igual que siempre.
--   ⚡ Tramo turbo: 6 al día en vez de 3 (el bot le pone 120 km/h a lo que se gane esa noche).
--   🥫 Latas: sin tope de 3 al día ni de 3 guardadas, y 1 minuto entre latas de la pista (el bot: 100 km/h).
--   🚀 Sprint: 2 esa noche (aparte del de ese día), y cuesta 25 horas en vez de 50 (eso lo cobra el bot).

create or replace function private.lgv_noche() returns boolean language sql stable as $$
  select now() >= timestamptz '2026-12-06 02:00+00' and now() < timestamptz '2026-12-06 04:00+00'
$$;
revoke all on function private.lgv_noche() from public, anon, authenticated;

-- 🚀 more than one sprint a day (only that night): the "1 a day" rule moves into lgv_sprint
alter table public.sprints add column if not exists n smallint not null default 1;
alter table public.sprints drop constraint if exists sprints_username_day_key;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'sprints_username_day_n_key') then
    alter table public.sprints add constraint sprints_username_day_n_key unique (username, day, n);
  end if;
end $$;

create or replace function public.lgv_sprint(p_token uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  u text := lower(private.lgv_token_user(p_token));
  t timestamptz; k int;
begin
  if u is null then raise exception 'Verifica tu @ primero'; end if;
  perform pg_advisory_xact_lock(hashtext('lgv_sprint_' || u));
  if private.lgv_noche() then
    if (select count(*) from sprints where username = u and ts >= timestamptz '2026-12-06 02:00+00' and ts < timestamptz '2026-12-06 04:00+00') >= 2 then
      raise exception 'Ya usaste tus 2 sprints de la Noche del Fantasma';
    end if;
    k := 1 + coalesce((select max(n) from sprints where username = u and day = private.lgv_today()), 0);
    insert into sprints (username, n) values (u, k) returning ts into t;
  else
    insert into sprints (username) values (u) on conflict (username, day, n) do nothing returning ts into t;
    if t is null then raise exception 'Ya usaste tu sprint de hoy. Mañana puedes otra vez'; end if;
  end if;
  return jsonb_build_object('ok', true, 'ts', extract(epoch from t));
end $$;

-- lo que tiene el jugador (+ si es la noche y cuántos tramos puede jugar hoy)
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
    'tramos_max', case when private.lgv_noche() then 6 else 3 end,
    'noche', private.lgv_noche(),
    'boost_end', (select extract(epoch from max(end_ts)) from energy_boosts where username = u and end_ts > now()));
end $$;

create or replace function public.lgv_can_grab(p_token uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  u text := lower(private.lgv_token_user(p_token));
  held int; today int; night boolean := private.lgv_noche();
begin
  if u is null then raise exception 'Verifica tu @ primero'; end if;
  perform pg_advisory_xact_lock(hashtext('lgv_can_' || u));
  today := (select count(*) from energy_cans where username = u and day = private.lgv_today());
  held  := (select count(*) from energy_cans where username = u) - (select count(*) from energy_boosts where username = u and kind = 'lata');
  if not night and today >= 3 then raise exception 'Ya juntaste tus 3 latas de hoy. Mañana hay más'; end if;
  if not night and held >= 3 then raise exception 'Ya tienes 3 latas guardadas. Tómate una para juntar más'; end if;
  if exists (select 1 from energy_cans where username = u and source = 'pista'
             and ts > now() - (case when night then interval '1 minute' else interval '3 minutes' end)) then
    raise exception 'Espera un poquito para la siguiente lata';
  end if;
  insert into energy_cans (username, source) values (u, 'pista');
  return jsonb_build_object('ok', true, 'cans', held + 1, 'cans_today', today + 1);
end $$;

create or replace function public.lgv_tramo_start(p_token uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  u text := lower(private.lgv_token_user(p_token));
  n int; tid uuid; lim int := case when private.lgv_noche() then 6 else 3 end;
begin
  if u is null then raise exception 'Verifica tu @ primero'; end if;
  perform pg_advisory_xact_lock(hashtext('lgv_tramo_' || u));
  n := (select count(*) from tramos where username = u and day = private.lgv_today());
  if n >= lim then raise exception 'Ya jugaste tus % tramos de hoy. Mañana hay más', lim; end if;
  insert into tramos (username) values (u) returning id into tid;
  return jsonb_build_object('ok', true, 'id', tid, 'left', lim - 1 - n);
end $$;

create or replace function public.lgv_tramo_end(p_token uuid, p_id uuid, p_minutes int, p_cans int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  u text := lower(private.lgv_token_user(p_token));
  tr tramos; m int; c int; held int; today int; t0 timestamptz; ht boolean; night boolean := private.lgv_noche();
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
  c := case when night then greatest(0, least(coalesce(p_cans, 0), 3))
            else greatest(0, least(coalesce(p_cans, 0), 3, 3 - today, 3 - held)) end;
  insert into energy_cans (username, source) select u, 'tramo' from generate_series(1, c);
  t0 := greatest(now(), coalesce((select max(end_ts) from energy_boosts where username = u), now()));
  if m > 0 then
    insert into energy_boosts (username, kind, start_ts, end_ts) values (u, 'tramo', t0, t0 + make_interval(mins => m));
  end if;
  update tramos set finished = now(), minutes = m, cans = c where id = tr.id;
  return jsonb_build_object('ok', true, 'minutes', m, 'cans', c, 'hora_turbo', ht, 'noche', night,
    'start', extract(epoch from t0), 'end', extract(epoch from t0 + make_interval(mins => m)));
end $$;

-- 🎁 ESCAPO: quien comente ESCAPO antes de que salga el Fantasma recibe +3 h en el tanque el sábado a las 8 pm.
-- El bot manda la lista de @ que lo comentaron; cada @ lo recibe una sola vez (unique username, kind, ref).
do $$ declare c record; begin
  for c in select conname from pg_constraint
           where conrelid = 'public.bonuses'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%kind%' loop
    execute format('alter table public.bonuses drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.bonuses add constraint bonuses_kind_check
  check (kind in ('checkin', 'invite', 'invited', 'vote', 'predict', 'predict_win', 'escapo'));

create or replace function public.lgv_escapo(s text, p_users jsonb)
returns int language plpgsql security definer set search_path = public as $$
declare u text; n int := 0; k int;
begin perform private.lgv_bot_ok(s);
  for u in select lower(value) from jsonb_array_elements_text(coalesce(p_users, '[]'::jsonb)) loop
    if u !~ '^[a-z0-9._]{1,30}$' then continue; end if;
    insert into bonuses (username, kind, ref, hours, ts) values (u, 'escapo', 'noche2026', 3, timestamptz '2026-12-06 02:00+00')
      on conflict (username, kind, ref) do nothing;
    get diagnostics k = row_count; n := n + k;
  end loop;
  return n;
end $$;
revoke all on function public.lgv_escapo(text, jsonb) from public;
grant execute on function public.lgv_escapo(text, jsonb) to anon, authenticated;
