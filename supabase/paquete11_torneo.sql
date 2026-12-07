-- La Gran Vuelta · paquete 11: 🏆 TORNEO DEL PUENTE.
-- Se pega una vez en Supabase → SQL Editor → Run. Se puede volver a correr sin romper nada (no cambia las fechas si ya existe).
-- Necesita energizantes.sql, carrera_diaria.sql y paquete8.sql (equipos) antes.
--
--   1. INSCRIPCIÓN: desde que corres esto hasta la medianoche (hora CDMX) de pasado mañana.
--   2. COMPETENCIA: los 2 días siguientes. Cada quien juega la 🏁 CARRERA DEL DÍA cuando quiera, las veces que quiera.
--      Cuenta tu mejor distancia de esos 2 días. Solo cuentan los inscritos.
--   3. RESULTADO (sale solo, la primera vez que alguien abre el torneo después del final):
--      · el mejor corredor gana +10 h en su tanque (bonuses kind 'torneo') y la insignia 🏆
--      · el equipo ganador (la suma de las mejores distancias de sus inscritos) pinta el Puente con su color y su nombre
--   Para cambiar fechas o premio:  update torneos set reg_end = '...', play_from = '...', play_to = '...', prize_hours = 10 where id = 'puente';

create table if not exists public.torneos (
  id text primary key, name text not null,
  reg_end timestamptz not null,          -- se cierra la inscripción (y empieza la competencia)
  play_from date not null, play_to date not null,   -- días de competencia (hora CDMX), inclusive
  prize_hours int not null default 10,
  closed boolean not null default false,
  win_user text, win_dist numeric, win_crew text, win_crew_name text, win_crew_color text);
create table if not exists public.torneo_inscritos (
  torneo text not null references public.torneos(id) on delete cascade, username text not null,
  ts timestamptz not null default now(), primary key (torneo, username));
alter table public.torneos enable row level security;
alter table public.torneo_inscritos enable row level security;

insert into public.torneos (id, name, reg_end, play_from, play_to)
values ('puente', 'Torneo del Puente',
        ((private.lgv_today() + 2)::timestamp at time zone 'America/Mexico_City'),
        private.lgv_today() + 2, private.lgv_today() + 3)
on conflict (id) do nothing;

-- deja guardar el premio en bonuses (kind 'torneo'), con todos los tipos que ya existían
do $$
declare lst text;
begin
  select string_agg(quote_literal(k), ', ') into lst from (
    select distinct kind as k from public.bonuses
    union select unnest(array['checkin', 'invite', 'invited', 'vote', 'predict', 'predict_win', 'escapo', 'rescate', 'heroe', 'torneo'])) x;
  alter table public.bonuses drop constraint if exists bonuses_kind_check;
  execute 'alter table public.bonuses add constraint bonuses_kind_check check (kind in (' || lst || '))';
end $$;

-- the best distance of each registered player in the competition days
create or replace function private.lgv_torneo_players(t text)
returns table (username text, best numeric, crew text) language sql stable security definer set search_path = public as $$
  select i.username, max(r.dist) as best, (select m.code from crew_members m where m.username = i.username) as crew
  from torneo_inscritos i join torneos tt on tt.id = i.torneo
  join race_runs r on lower(r.username) = i.username and r.day between tt.play_from and tt.play_to
  where i.torneo = t group by i.username
$$;

-- the state of a tournament (and the prize, once, when it is over)
create or replace function public.lgv_torneo(p_token uuid default null, p_id text default 'puente')
returns jsonb language plpgsql security definer set search_path = public as $$
declare t torneos; u text := lower(private.lgv_token_user(p_token)); fin timestamptz; w record; c record;
begin
  select * into t from torneos where id = p_id; if not found then return null; end if;
  fin := ((t.play_to + 1)::timestamp at time zone 'America/Mexico_City');
  if not t.closed and now() >= fin then
    select * into w from private.lgv_torneo_players(p_id) order by best desc limit 1;
    select p.crew as code, sum(p.best) as total into c from private.lgv_torneo_players(p_id) p where p.crew is not null group by p.crew order by sum(p.best) desc limit 1;
    if w.username is not null then
      insert into bonuses (username, kind, ref, hours, ts) values (w.username, 'torneo', p_id, t.prize_hours, now()) on conflict do nothing;
    end if;
    update torneos set closed = true, win_user = w.username, win_dist = w.best, win_crew = c.code,
      win_crew_name = (select name from crews where code = c.code), win_crew_color = (select color from crews where code = c.code)
      where id = p_id returning * into t;
  end if;
  return jsonb_build_object('id', t.id, 'name', t.name, 'reg_end', extract(epoch from t.reg_end)::bigint, 'end', extract(epoch from fin)::bigint,
    'play_from', t.play_from, 'play_to', t.play_to, 'prize', t.prize_hours, 'now', extract(epoch from now())::bigint,
    'n', (select count(*) from torneo_inscritos where torneo = p_id),
    'me_in', u is not null and exists (select 1 from torneo_inscritos where torneo = p_id and username = u),
    'mine', (select jsonb_build_object('rank', rk, 'best', best, 'next', nx) from (
        select username, best, rank() over (order by best desc) as rk, lag(best) over (order by best desc) as nx
        from private.lgv_torneo_players(p_id)) x where x.username = u),
    'players', coalesce((select jsonb_agg(jsonb_build_array(username, best) order by best desc) from (select * from private.lgv_torneo_players(p_id) order by best desc limit 30) x), '[]'::jsonb),
    'crews', coalesce((select jsonb_agg(jsonb_build_array(crew, total, n) order by total desc) from (
        select crew, sum(best) as total, count(*) as n from private.lgv_torneo_players(p_id) where crew is not null group by crew) x), '[]'::jsonb),
    'closed', t.closed, 'win_user', t.win_user, 'win_dist', t.win_dist,
    'win_crew', t.win_crew, 'win_crew_name', t.win_crew_name, 'win_crew_color', t.win_crew_color);
end $$;

-- sign up (only while the registration is open; you need your verified @)
create or replace function public.lgv_torneo_join(p_token uuid, p_id text default 'puente')
returns jsonb language plpgsql security definer set search_path = public as $$
declare u text := lower(private.lgv_token_user(p_token)); t torneos;
begin
  if u is null then return jsonb_build_object('error', 'Primero verifica tu @'); end if;
  select * into t from torneos where id = p_id; if not found then return jsonb_build_object('error', 'No hay torneo'); end if;
  if now() >= t.reg_end then return jsonb_build_object('error', 'La inscripción ya cerró'); end if;
  insert into torneo_inscritos (torneo, username) values (p_id, u) on conflict do nothing;
  return public.lgv_torneo(p_token, p_id);
end $$;

revoke all on function private.lgv_torneo_players(text) from public, anon, authenticated;
revoke all on function public.lgv_torneo(uuid, text) from public;
revoke all on function public.lgv_torneo_join(uuid, text) from public;
grant execute on function public.lgv_torneo(uuid, text) to anon, authenticated;
grant execute on function public.lgv_torneo_join(uuid, text) to anon, authenticated;
