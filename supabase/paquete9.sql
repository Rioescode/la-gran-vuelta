-- La Gran Vuelta · paquete 9: 🦸 HÉROE DE LA SEMANA (el que más rescata).
-- Se pega una vez en Supabase → SQL Editor → Run. Se puede volver a correr sin romper nada.
--
--   Cada semana (lunes a domingo, hora de CDMX) se cuentan los 🛟 rescates que hizo cada quien.
--   El que más rescató gana 10 horas en su tanque (bonuses kind 'heroe') y la insignia 🦸 en su ficha toda la semana siguiente.
--   Empate: gana el que llegó primero a ese número de rescates.
--   El premio se entrega solo: la primera vez que alguien abre la pestaña de rescates el lunes (no hace falta hacer nada).
--   Para cambiar el premio, cambia el 10 de abajo (HORAS DEL PREMIO).

-- deja guardar el premio en bonuses (kind 'heroe'), con todos los tipos que ya existían
do $$
declare lst text;
begin
  select string_agg(quote_literal(k), ', ') into lst from (
    select distinct kind as k from public.bonuses
    union select unnest(array['checkin', 'invite', 'invited', 'vote', 'predict', 'predict_win', 'escapo', 'rescate', 'heroe'])) x;
  alter table public.bonuses drop constraint if exists bonuses_kind_check;
  execute 'alter table public.bonuses add constraint bonuses_kind_check check (kind in (' || lst || '))';
end $$;

-- ranking de una semana: [[@, rescates], ...] (el primero es el que va ganando)
create or replace function private.lgv_rescue_rank(p_monday date)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select jsonb_agg(jsonb_build_array(giver, n) order by n desc, last_ts asc)
    from (select giver, count(*) as n, max(ts) as last_ts from rescues
          where day >= p_monday and day < p_monday + 7 group by giver) r), '[]'::jsonb)
$$;

-- la tabla de héroes: esta semana, y el ganador de la semana pasada (al que se le entrega el premio aquí mismo, una sola vez)
create or replace function public.lgv_rescue_board()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  mon date := date_trunc('week', private.lgv_today())::date;     -- lunes de esta semana
  prev jsonb := private.lgv_rescue_rank(mon - 7);
  win text := prev -> 0 ->> 0;
  premio int := 10;                                               -- ⬅ HORAS DEL PREMIO
begin
  if win is not null then
    insert into bonuses (username, kind, ref, hours, ts) values (win, 'heroe', (mon - 7)::text, premio, now())
      on conflict do nothing;
  end if;
  return jsonb_build_object('week', private.lgv_rescue_rank(mon), 'monday', mon,
    'last', case when win is null then null else jsonb_build_object('u', win, 'n', (prev -> 0 ->> 1)::int, 'h', premio) end);
end $$;

revoke all on function private.lgv_rescue_rank(date) from public;
revoke all on function public.lgv_rescue_board() from public;
grant execute on function public.lgv_rescue_board() to anon, authenticated;
