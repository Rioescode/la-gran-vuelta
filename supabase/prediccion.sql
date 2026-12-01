-- La Gran Vuelta · 🔮 Predicción diaria (sustituye a la votación).
-- Se pega una vez en Supabase → SQL Editor → Run. Se puede volver a correr sin romper nada.
--
-- Reglas:
--   Cada día (hora de Ciudad de México) se apuesta quién irá #1 MAÑANA a las 9 pm.
--   Apostar da +15 min al momento (una vez por ronda; se puede cambiar de corredor ese día sin ganar más).
--   A las 9 pm de ese día, ig_sync.py mira quién va #1 y llama a lgv_predict_resolve:
--   los que acertaron ganan +1 h. Las horas van a la tabla bonuses, como la recarga y las invitaciones.
--   round = fecha (CDMX) del día en que se decide.

create table if not exists public.predictions (
  round     date        not null,
  username  text        not null,
  pick      text        not null,
  ts        timestamptz not null default now(),
  primary key (round, username)
);
create table if not exists public.predict_rounds (
  round        date primary key,
  winner       text not null,
  resolved_at  timestamptz not null default now()
);
alter table public.predictions    enable row level security;
alter table public.predict_rounds enable row level security;

-- bonuses acepta los dos tipos nuevos
do $$ declare c record; begin
  for c in select conname from pg_constraint
           where conrelid = 'public.bonuses'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%kind%' loop
    execute format('alter table public.bonuses drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.bonuses add constraint bonuses_kind_check
  check (kind in ('checkin', 'invite', 'invited', 'vote', 'predict', 'predict_win'));

-- la votación se cierra
update public.polls set open = false where open;

create or replace function private.lgv_token_user(p_token uuid) returns text
language sql stable security definer set search_path = public as $$
  select username from claims where id = p_token and status = 'verified'
$$;
revoke all on function private.lgv_token_user(uuid) from public, anon, authenticated;

create or replace function private.lgv_today() returns date
language sql stable as $$ select (now() at time zone 'America/Mexico_City')::date $$;

-- apostar (o cambiar la apuesta del día) por la ronda de mañana
create or replace function public.lgv_predict(p_token uuid, p_pick text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  u   text := private.lgv_token_user(p_token);
  p   text := lower(regexp_replace(trim(coalesce(p_pick, '')), '^@+', ''));
  r   date := private.lgv_today() + 1;
  n   int;
begin
  if u is null then raise exception 'Verifica tu @ primero'; end if;
  if p !~ '^[a-z0-9._]{1,30}$' then raise exception 'Ese corredor no parece válido'; end if;
  insert into predictions (round, username, pick) values (r, u, p)
    on conflict (round, username) do update set pick = excluded.pick, ts = now();
  insert into bonuses (username, kind, ref, hours, ts) values (u, 'predict', r::text, 0.25, now())
    on conflict do nothing;
  get diagnostics n = row_count;
  return jsonb_build_object('round', r, 'pick', p, 'hours', case when n > 0 then 0.25 else 0 end, 'already', n = 0);
end $$;

-- estado para la web: ronda abierta (mañana), ronda en juego (hoy) y la última resuelta
create or replace function public.lgv_prediction(p_token uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  u  text := case when p_token is null then null else private.lgv_token_user(p_token) end;
  t  date := private.lgv_today();
  lr predict_rounds;
  counts jsonb;
begin
  select * into lr from predict_rounds order by round desc limit 1;
  return jsonb_build_object(
    'open', jsonb_build_object('round', t + 1,
      'cutoff', extract(epoch from ((t + 1) + time '21:00') at time zone 'America/Mexico_City'),
      'mine', (select pick from predictions where round = t + 1 and username = u),
      'counts', coalesce((select jsonb_object_agg(pick, n) from (select pick, count(*) n from predictions where round = t + 1 group by pick) x), '{}')),
    'live', jsonb_build_object('round', t,
      'cutoff', extract(epoch from (t + time '21:00') at time zone 'America/Mexico_City'),
      'resolved', exists (select 1 from predict_rounds where round = t),
      'mine', (select pick from predictions where round = t and username = u),
      'counts', coalesce((select jsonb_object_agg(pick, n) from (select pick, count(*) n from predictions where round = t group by pick) x), '{}')),
    'last', case when lr.round is null then null else jsonb_build_object('round', lr.round, 'winner', lr.winner,
      'mine', (select pick from predictions where round = lr.round and username = u),
      'total', (select count(*) from predictions where round = lr.round),
      'right', (select count(*) from predictions where round = lr.round and pick = lower(lr.winner))) end);
end $$;

-- lo llama ig_sync.py (con el mismo secreto que lgv_ingest) cuando ya pasó la hora de cierre
create or replace function public.lgv_predict_resolve(s text, p_round date, p_winner text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  w text := lower(p_winner);
  n int := 0;
begin
  if not exists (select 1 from private.config where key = 'ingest_secret' and value = s) then
    raise exception 'no autorizado';
  end if;
  if now() < ((p_round + time '21:00') at time zone 'America/Mexico_City') then
    raise exception 'esa ronda aún no cierra';
  end if;
  if not exists (select 1 from predictions where round = p_round) then   -- nobody bet: nothing to decide
    return jsonb_build_object('already', true, 'empty', true);
  end if;
  insert into predict_rounds (round, winner) values (p_round, w) on conflict do nothing;
  if not found then return jsonb_build_object('already', true); end if;
  insert into bonuses (username, kind, ref, hours, ts)
    select username, 'predict_win', p_round::text, 1, now() from predictions where round = p_round and pick = w
    on conflict do nothing;
  get diagnostics n = row_count;
  return jsonb_build_object('already', false, 'winners', n);
end $$;

revoke all on function public.lgv_predict(uuid, text)          from public;
revoke all on function public.lgv_prediction(uuid)              from public;
revoke all on function public.lgv_predict_resolve(text, date, text) from public;
grant execute on function public.lgv_predict(uuid, text)           to anon, authenticated;
grant execute on function public.lgv_prediction(uuid)               to anon, authenticated;
grant execute on function public.lgv_predict_resolve(text, date, text) to anon, authenticated;
