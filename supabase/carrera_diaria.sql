-- La Gran Vuelta · 🏁 CARRERA DEL DÍA: todos corren la misma pista de 45 s (la del día) contra las grabaciones de los demás.
-- Necesita energizantes.sql (private.lgv_today, private.lgv_token_user) antes.
-- Se pega una vez en Supabase → SQL Editor → Run. Se puede volver a correr.
--
-- Reglas (las pone el servidor):
--   · Cada partida manda su grabación (2 letras cada 0.1 s: carril+salto y velocidad). El servidor cuenta los metros con esa grabación.
--   · Se queda tu mejor partida del día. Puedes jugar las veces que quieras.
--   · Una grabación que va más rápido de lo que se puede correr no cuenta.

create table if not exists public.race_runs (
  day date not null, username text not null, dist numeric not null, ghost text not null,
  plays int not null default 1, ts timestamptz not null default now(), primary key (day, username));
alter table public.race_runs enable row level security;

-- metres of a recording, or null if it is not a real run
create or replace function private.lgv_race_dist(g text) returns numeric language plpgsql immutable as $$
declare n int; i int; v int; d numeric := 0; fast int := 0;
begin
  if g is null or g !~ '^v5([a-j][0-9a-z])+$' then return null; end if;
  n := (length(g) - 2) / 2;
  if n < 400 or n > 460 then return null; end if;                       -- 40 to 46 seconds
  for i in 0 .. n - 1 loop
    v := position(substr(g, 4 + i * 2, 1) in '0123456789abcdefghijklmnopqrstuvwxyz') - 1;
    if v > 15 + 0.34 * (i / 10.0) + 2 then fast := fast + 1; end if;   -- faster than running: only the 🚀 rocket (3 s, at most 3 times)
    d := d + v * 0.1;
  end loop;
  if fast > 140 then return null; end if;
  return round(d, 1);
end $$;
revoke all on function private.lgv_race_dist(text) from public, anon, authenticated;

-- 🏁 send a run: keeps your best of the day
create or replace function public.lgv_race_submit(p_token uuid, p_ghost text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u text := lower(private.lgv_token_user(p_token)); d numeric := private.lgv_race_dist(p_ghost); dy date := private.lgv_today(); b numeric;
begin
  if u is null then raise exception 'Verifica tu @ primero'; end if;
  if d is null then raise exception 'Esa carrera no se pudo contar'; end if;
  insert into race_runs (day, username, dist, ghost) values (dy, u, d, p_ghost)
    on conflict (day, username) do update set plays = race_runs.plays + 1,
      dist = greatest(race_runs.dist, excluded.dist),
      ghost = case when excluded.dist > race_runs.dist then excluded.ghost else race_runs.ghost end,
      ts = case when excluded.dist > race_runs.dist then now() else race_runs.ts end;
  b := (select dist from race_runs where day = dy and username = u);
  return jsonb_build_object('ok', true, 'dist', d, 'best', b, 'new', d >= b,
    'rank', (select count(*) + 1 from race_runs where day = dy and (dist > b or (dist = b and ts < (select ts from race_runs where day = dy and username = u)))),
    'n', (select count(*) from race_runs where day = dy));
end $$;

-- 🏁 today's table (top 50), the 7 best recordings to race against, and yours
create or replace function public.lgv_race_day(p_token uuid default null)
returns jsonb language sql stable security definer set search_path = public as $$
  with t as (select username, dist, ghost, ts, row_number() over (order by dist desc, ts) rk from race_runs where day = private.lgv_today()),
       m as (select * from t where username = lower(private.lgv_token_user(p_token)))
  select jsonb_build_object('day', private.lgv_today(), 'n', (select count(*) from t),
    'top', coalesce((select jsonb_agg(jsonb_build_object('u', username, 'd', dist) order by rk) from t where rk <= 50), '[]'::jsonb),
    'ghosts', coalesce((select jsonb_agg(jsonb_build_object('u', username, 'd', dist, 'g', ghost) order by rk) from t where rk <= 7), '[]'::jsonb),
    'mine', (select jsonb_build_object('d', dist, 'rank', rk, 'g', ghost) from m),
    'yesterday', coalesce((select jsonb_agg(jsonb_build_object('u', username, 'd', dist) order by dist desc, ts)
       from (select * from race_runs where day = private.lgv_today() - 1 order by dist desc, ts limit 3) y), '[]'::jsonb))
$$;

do $$ declare f text; begin
  foreach f in array array['lgv_race_submit(uuid, text)', 'lgv_race_day(uuid)'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
end $$;
