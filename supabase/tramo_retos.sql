-- La Gran Vuelta · ⚔️ duelos, 🏆 récord de la semana y 🥇 aviso al campeón del día del ⚡ TRAMO TURBO.
-- Necesita antes tramo_fantasma.sql (la columna ghost). Se pega una vez en Supabase → SQL Editor → Run.
-- Se puede volver a correr sin romper nada.

-- ⚔️ un duelo ganado: cada tramo tuyo solo puede ganar 1 duelo y cada duelo se gana 1 vez por persona
create table if not exists public.duel_wins (
  username text not null, duel_id uuid not null, my_tramo uuid not null unique, ts timestamptz not null default now(),
  primary key (username, duel_id));
alter table public.duel_wins enable row level security;

-- 🥇 a quién ya se le avisó que fue el #1 del día
create table if not exists public.champ_sent (
  day date primary key, username text not null, comment_id text, how text, ts timestamptz not null default now());
alter table public.champ_sent enable row level security;

-- el tramo que te retaron a ganar (su fantasma y sus minutos); vale 7 días
create or replace function public.lgv_duel(p_id uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select jsonb_build_object('username', username, 'minutes', minutes, 'ghost', ghost)
    from tramos where id = p_id and finished is not null and ghost is not null and finished > now() - interval '7 days'), '{}'::jsonb)
$$;

-- cobrar el duelo: tu tramo (ya cobrado, hecho después del reto) tiene más minutos que el del retador → +10 min a 60 km/h
create or replace function public.lgv_duel_claim(p_token uuid, p_tramo uuid, p_duel uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  u text := lower(private.lgv_token_user(p_token));
  mine tramos; d tramos; e timestamptz;
begin
  if u is null then raise exception 'Verifica tu @ primero'; end if;
  perform pg_advisory_xact_lock(hashtext('lgv_duel_' || u));
  select * into mine from tramos where id = p_tramo and username = u and finished is not null;
  select * into d from tramos where id = p_duel and finished is not null and finished > now() - interval '7 days';
  if mine.id is null or d.id is null then return jsonb_build_object('ok', false, 'why', 'no'); end if;
  if d.username = u then return jsonb_build_object('ok', false, 'why', 'tuyo'); end if;
  if mine.started < d.finished then return jsonb_build_object('ok', false, 'why', 'antes'); end if;
  if coalesce(mine.minutes, 0) <= coalesce(d.minutes, 0) then return jsonb_build_object('ok', false, 'why', 'perdiste', 'need', d.minutes); end if;
  if exists (select 1 from duel_wins where (username = u and duel_id = d.id) or my_tramo = mine.id) then
    return jsonb_build_object('ok', false, 'why', 'ya'); end if;
  insert into duel_wins (username, duel_id, my_tramo) values (u, d.id, mine.id);
  e := private.lgv_add_boost(u, 'reto', 10);
  return jsonb_build_object('ok', true, 'minutes', 10, 'rival', d.username, 'end', extract(epoch from e));
end $$;

-- 🏆 récord de la semana (lunes a domingo, hora de CDMX): el mejor tramo de cada quien
create or replace function public.lgv_top_week()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select jsonb_agg(jsonb_build_array(username, best) order by best desc, first) from (
      select username, max(minutes) as best, min(finished) as first from tramos
      where day >= date_trunc('week', private.lgv_today())::date and finished is not null and minutes > 0
      group by username order by best desc, first limit 5) x), '[]'::jsonb)
$$;

-- 🥇 para el bot: el #1 de ayer (si aún no se le avisó) y un comentario suyo de los últimos 7 días
--    que no se haya usado para otro mensaje (Instagram deja 1 mensaje privado por comentario)
create or replace function public.lgv_champ_todo(s text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare dy date; w record; cid text;
begin perform private.lgv_bot_ok(s);
  dy := private.lgv_today() - 1;
  if exists (select 1 from champ_sent where day = dy) then return null; end if;
  select username, minutes into w from tramos where day = dy and finished is not null and minutes > 0
    order by minutes desc, finished limit 1;
  if w.username is null then return null; end if;
  select c.id into cid from ig_comments c
    where lower(c.username) = w.username and c.ts > now() - interval '7 days'
      and c.id not in (select comment_id from dm_sent where comment_id is not null)
      and c.id not in (select comment_id from champ_sent where comment_id is not null)
    order by c.ts desc limit 1;
  return jsonb_build_object('day', dy, 'username', w.username, 'minutes', w.minutes, 'comment_id', cid);
end $$;
create or replace function public.lgv_champ_mark(s text, p_day date, p_user text, p_comment text, p_how text)
returns void language plpgsql security definer set search_path = public as $$
begin perform private.lgv_bot_ok(s);
  insert into champ_sent (day, username, comment_id, how) values (p_day, lower(p_user), p_comment, p_how) on conflict (day) do nothing;
end $$;

do $$ declare f text; begin
  foreach f in array array['lgv_duel(uuid)', 'lgv_duel_claim(uuid, uuid, uuid)', 'lgv_top_week()',
    'lgv_champ_todo(text)', 'lgv_champ_mark(text, date, text, text, text)'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
end $$;
