-- La Gran Vuelta · paquete 5: 🟢 cuántos están viendo el juego ahora mismo y 👥 cuántos jugaron en las últimas 24 horas.
-- Cada página abierta avisa cada minuto; cuenta las que avisaron en los últimos 2 minutos.
-- Se pega una vez en Supabase → SQL Editor → Run. Se puede volver a correr sin romper nada.

create table if not exists public.online (sid text primary key, at timestamptz not null default now());
alter table public.online enable row level security;   -- nadie la lee directo: solo con las funciones de abajo

create or replace function public.lgv_ping(p_sid text)
returns int language plpgsql security definer set search_path = public as $$
begin
  if p_sid is null or length(p_sid) < 8 or length(p_sid) > 40 then return null; end if;
  insert into online (sid, at) values (p_sid, now()) on conflict (sid) do update set at = now();
  if random() < 0.05 then delete from online where at < now() - interval '10 minutes'; end if;
  return (select count(*) from online where at > now() - interval '2 minutes');
end $$;

create or replace function public.lgv_online()
returns int language sql stable security definer set search_path = public as $$
  select count(*)::int from online where at > now() - interval '2 minutes'
$$;

-- 🟢 + 👥 los dos números de una vez: cuántos están viendo ahora y cuántos jugadores distintos entraron en las últimas 24 horas
-- (de la tabla visits: un id anónimo por navegador)
create index if not exists visits_ts on public.visits (ts);
create or replace function public.lgv_presence(p_sid text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare n int;
begin
  n := lgv_ping(p_sid);
  return jsonb_build_object('live', n, 'day', (select count(distinct vid) from visits where ts > now() - interval '24 hours'));
end $$;

do $$ declare f text; begin
  foreach f in array array['lgv_ping(text)', 'lgv_online()', 'lgv_presence(text)'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
end $$;
