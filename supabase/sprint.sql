-- La Gran Vuelta · 🚀 SPRINT: un jugador verificado quema 50 horas de su tanque para correr 1 hora al triple (120 km/h).
-- Se pega una vez en Supabase → SQL Editor → Run. Se puede volver a correr sin romper nada.
--
-- Reglas:
--   Solo jugadores verificados (su token del navegador). Máximo 1 sprint por día (hora de la Ciudad de México).
--   Cuesta 50 horas en total (la hora del sprint incluida). Si al momento de pedirlo no tenía 50 horas en el tanque,
--   el bot lo ignora y no le quita nada (la web ya no deja pedirlo sin 50 horas).
--   No se suma con el 🔥 TURBO de likes: en sprint va a 120 km/h aunque haya turbo.
--   El bot (ig_sync.py) lee los sprints con lgv_sprints(s) cada 10 minutos y los aplica a los km.

create table if not exists public.sprints (
  id        bigserial   primary key,
  username  text        not null,
  ts        timestamptz not null default now(),
  day       date        not null default ((now() at time zone 'America/Mexico_City')::date),
  unique (username, day)
);
alter table public.sprints enable row level security;

create schema if not exists private;
create or replace function private.lgv_token_user(p_token uuid) returns text
language sql stable security definer set search_path = public as $$
  select username from claims where id = p_token and status = 'verified'
$$;
revoke all on function private.lgv_token_user(uuid) from public, anon, authenticated;

-- pedir el sprint (empieza en este momento)
create or replace function public.lgv_sprint(p_token uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  u text := private.lgv_token_user(p_token);
  t timestamptz;
begin
  if u is null then raise exception 'Verifica tu @ primero'; end if;
  insert into sprints (username) values (lower(u)) on conflict (username, day) do nothing returning ts into t;
  if t is null then raise exception 'Ya usaste tu sprint de hoy. Mañana puedes otra vez'; end if;
  return jsonb_build_object('ok', true, 'ts', extract(epoch from t));
end $$;

-- ¿ya lo usó hoy? (para el botón de la web)
create or replace function public.lgv_sprint_today(p_token uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('used', exists (
    select 1 from sprints where username = lower(private.lgv_token_user(p_token))
      and day = (now() at time zone 'America/Mexico_City')::date))
$$;

-- para el bot: todos los sprints [[@, epoch]]
create or replace function public.lgv_sprints(s text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from private.config where key = 'ingest_secret' and value = s) then
    raise exception 'no autorizado';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_array(username, extract(epoch from ts)::bigint) order by ts) from sprints), '[]'::jsonb);
end $$;

revoke all on function public.lgv_sprint(uuid)       from public;
revoke all on function public.lgv_sprint_today(uuid) from public;
revoke all on function public.lgv_sprints(text)      from public;
grant execute on function public.lgv_sprint(uuid)       to anon, authenticated;
grant execute on function public.lgv_sprint_today(uuid) to anon, authenticated;
grant execute on function public.lgv_sprints(text)      to anon, authenticated;
