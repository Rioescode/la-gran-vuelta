-- La Gran Vuelta · 👻 LA NOCHE DEL FANTASMA: los ⚡ boosts de la pista (corriendo a pie con tu corredor).
-- Se pega una vez en Supabase → SQL Editor → Run. Se puede volver a correr sin romper nada.
-- Cada ⚡ que agarras = 20 segundos más rápido. Seguidos suben de nivel: nb1 70 · nb2 80 · nb3 90 · nb4 100 · nb5 120 km/h
-- (el bot pone la velocidad). Solo de 7:40 a 10:30 pm hora de CDMX del sábado 5 dic 2026, uno cada 3 s como mucho.

alter table public.energy_boosts drop constraint if exists energy_boosts_kind_check;
alter table public.energy_boosts add constraint energy_boosts_kind_check
  check (kind in ('lata', 'tramo', 'animo', 'reto', 'ruleta', 'oro', 'rebase', 'mision', 'caja', 'rival', 'nb1', 'nb2', 'nb3', 'nb4', 'nb5'));

create or replace function public.lgv_noche_boost(p_token uuid, p_reset boolean default false, p_gold boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  u text := lower(private.lgv_token_user(p_token));
  last record; lvl int; t0 timestamptz := now(); t1 timestamptz;
begin
  if u is null then raise exception 'Verifica tu @ primero'; end if;
  if t0 < timestamptz '2026-12-06 01:40+00' or t0 >= timestamptz '2026-12-06 04:30+00' then
    raise exception 'Los boosts solo salen en la Noche del Fantasma';
  end if;
  perform pg_advisory_xact_lock(hashtext('lgv_nb_' || u));
  select start_ts, end_ts, substr(kind, 3)::int as k into last from energy_boosts
    where username = u and kind like 'nb_' order by start_ts desc limit 1;
  if found and last.start_ts > t0 - interval '3 seconds' then raise exception 'Muy rápido: espera el siguiente boost'; end if;
  if p_gold then
    if exists (select 1 from energy_boosts where username = u and kind = 'nb5' and start_ts > t0 - interval '45 seconds'
               and end_ts - start_ts > interval '20 seconds') then raise exception 'Muy rápido: una estrella a la vez'; end if;
    lvl := 5;
  elsif found and not p_reset and last.end_ts > t0 - interval '6 seconds' then lvl := least(5, last.k + 1);
  else lvl := 1;
  end if;
  t1 := t0 + interval '20 seconds';
  if p_gold then t1 := t1 + interval '1 millisecond'; end if;   -- (marks the star, for its 45 s limit)
  insert into energy_boosts (username, kind, start_ts, end_ts) values (u, 'nb' || lvl, t0, t1);
  return jsonb_build_object('ok', true, 'lvl', lvl, 'start', extract(epoch from t0), 'end', extract(epoch from t1));
end $$;
revoke all on function public.lgv_noche_boost(uuid, boolean, boolean) from public;
grant execute on function public.lgv_noche_boost(uuid, boolean, boolean) to anon, authenticated;

-- 🕣 the escape powers (6 tramos, cans without limit, 2 sprints) last until the Fantasma stops: 7:40 pm countdown → 10:30 pm CDMX
create or replace function private.lgv_noche() returns boolean language sql stable as $$
  select now() >= timestamptz '2026-12-06 01:40+00' and now() < timestamptz '2026-12-06 04:30+00'
$$;
revoke all on function private.lgv_noche() from public, anon, authenticated;
