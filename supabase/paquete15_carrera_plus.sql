-- La Gran Vuelta · paquete 15: 🏁 CARRERA DEL DÍA PLUS
-- Se pega una vez en Supabase → SQL Editor → Run. Se puede volver a correr. Necesita carrera_diaria.sql y paquete8.sql antes.
--   · 🤝 fantasmas de tu equipo en la carrera (lgv_race_team)
--   · 💬 chat rápido del equipo con mensajes fijos (lgv_crew_say / lgv_crew_msgs)
--   · ✅ retos del día: +15 min cada uno (lgv_reto_claim)
--   · 🔥 racha de carrera: premios a los 3, 7, 14 y 30 días seguidos (lgv_race_streak)

-- las horas de premio aceptan fracciones (15 min = 0.25 h)
do $$
begin
  if (select data_type from information_schema.columns where table_schema = 'public' and table_name = 'bonuses' and column_name = 'hours') in ('integer', 'smallint', 'bigint') then
    begin
      alter table public.bonuses alter column hours type numeric;
    exception when others then raise notice 'No se pudo cambiar bonuses.hours a numeric: %', sqlerrm;
    end;
  end if;
end $$;

-- deja guardar los tipos nuevos 'reto' y 'racha_c' (conserva todos los que ya existían)
do $$
declare lst text;
begin
  select string_agg(quote_literal(k), ', ') into lst from (
    select distinct kind as k from public.bonuses
    union select (regexp_matches(coalesce((select pg_get_constraintdef(oid) from pg_constraint where conname = 'bonuses_kind_check'), ''), '''([^'']+)''', 'g'))[1]
    union select unnest(array['checkin', 'invite', 'invited', 'vote', 'predict', 'predict_win', 'escapo', 'rescate', 'heroe', 'torneo', 'reto', 'racha_c'])) x;
  alter table public.bonuses drop constraint if exists bonuses_kind_check;
  execute 'alter table public.bonuses add constraint bonuses_kind_check check (kind in (' || lst || '))';
end $$;

-- 🤝 the best run of today of each teammate (to run next to them as a green ghost)
create or replace function public.lgv_race_team(p_token uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('u', r.username, 'd', r.dist, 'g', r.ghost) order by r.dist desc), '[]'::jsonb)
  from race_runs r
  join crew_members m on m.username = r.username
  where r.day = private.lgv_today()
    and m.code = (select code from crew_members where username = lower(private.lgv_token_user(p_token)))
    and r.username <> lower(coalesce(private.lgv_token_user(p_token), ''))
$$;

-- 💬 quick team chat: only fixed messages (k = number of the message), nothing to moderate
create table if not exists public.crew_msgs (
  id bigserial primary key, code text not null, username text not null, k int not null, ts timestamptz not null default now());
create index if not exists crew_msgs_code_ts on public.crew_msgs (code, ts desc);
alter table public.crew_msgs enable row level security;

create or replace function public.lgv_crew_say(p_token uuid, p_k int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u text := lower(private.lgv_token_user(p_token)); c text;
begin
  if u is null then raise exception 'Verifica tu @ primero'; end if;
  if p_k is null or p_k < 0 or p_k > 7 then raise exception 'Mensaje no válido'; end if;
  select code into c from crew_members where username = u;
  if c is null then raise exception 'Primero únete a un equipo'; end if;
  if exists (select 1 from crew_msgs where username = u and ts > now() - interval '20 seconds') then raise exception 'Espera unos segundos para mandar otro'; end if;
  insert into crew_msgs (code, username, k) values (c, u, p_k);
  delete from crew_msgs where code = c and id not in (select id from crew_msgs where code = c order by ts desc limit 60);
  return jsonb_build_object('ok', true);
end $$;

-- the last 25 messages of my team: [[username, k, unix seconds], ...]
create or replace function public.lgv_crew_msgs(p_token uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_array(x.username, x.k, floor(extract(epoch from x.ts))::bigint) order by x.ts desc), '[]'::jsonb)
  from (select * from crew_msgs
        where code = (select code from crew_members where username = lower(private.lgv_token_user(p_token)))
        order by ts desc limit 25) x
$$;

-- ✅ retos del día: +15 min each, once a day. Needs a race run today; 'meta' is checked against your best distance
create or replace function public.lgv_reto_claim(p_token uuid, p_k text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u text := lower(private.lgv_token_user(p_token)); b numeric; n int;
begin
  if u is null then return jsonb_build_object('error', 'Verifica tu @ primero'); end if;
  if p_k not in ('limpio', 'combo', 'meta') then return jsonb_build_object('error', 'Reto no válido'); end if;
  select dist into b from race_runs where day = private.lgv_today() and username = u;
  if b is null then return jsonb_build_object('error', 'Primero corre la carrera de hoy'); end if;
  if p_k = 'meta' and b < 800 then return jsonb_build_object('error', 'Aún no llegas a 800 m'); end if;
  insert into bonuses (username, kind, ref, hours, ts) values (u, 'reto', private.lgv_today()::text || ':' || p_k, 0.25, now()) on conflict do nothing;
  get diagnostics n = row_count;
  return jsonb_build_object('ok', true, 'new', n > 0);
end $$;

-- 🔥 racha de carrera: days in a row with a run (today, or until yesterday if you haven't run yet today)
create or replace function public.lgv_race_streak(p_token uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u text := lower(private.lgv_token_user(p_token)); d date := private.lgv_today(); s int := 0; st date; pz numeric := 0; n int;
begin
  if u is null then return jsonb_build_object('streak', 0); end if;
  if not exists (select 1 from race_runs where username = u and day = d) then d := d - 1; end if;
  while exists (select 1 from race_runs where username = u and day = d) loop s := s + 1; st := d; d := d - 1; end loop;
  if s in (3, 7, 14, 30) then
    insert into bonuses (username, kind, ref, hours, ts)
      values (u, 'racha_c', s::text || ':' || st::text, case s when 3 then 0.5 when 7 then 1 when 14 then 2 else 3 end, now()) on conflict do nothing;
    get diagnostics n = row_count;
    if n > 0 then pz := case s when 3 then 0.5 when 7 then 1 when 14 then 2 else 3 end; end if;
  end if;
  return jsonb_build_object('streak', s, 'prize', pz);
end $$;

do $$
declare f text;
begin
  foreach f in array array['lgv_race_team(uuid)', 'lgv_crew_say(uuid, int)', 'lgv_crew_msgs(uuid)', 'lgv_reto_claim(uuid, text)', 'lgv_race_streak(uuid)'] loop
    execute 'revoke all on function public.' || f || ' from public';
    execute 'grant execute on function public.' || f || ' to anon, authenticated';
  end loop;
end $$;
