-- La Gran Vuelta · paquete 8b: deja que los 🛟 rescates guarden su hora en bonuses (kind 'rescate').
-- Se pega una vez en Supabase → SQL Editor → Run. Se puede volver a correr sin romper nada.
-- (Rehace la lista de tipos permitidos con todos los que ya existen + 'rescate', así no choca con nada guardado.)
do $$
declare lst text;
begin
  select string_agg(quote_literal(k), ', ') into lst from (
    select distinct kind as k from public.bonuses
    union select unnest(array['checkin', 'invite', 'invited', 'vote', 'predict', 'predict_win', 'escapo', 'rescate'])) x;
  alter table public.bonuses drop constraint if exists bonuses_kind_check;
  execute 'alter table public.bonuses add constraint bonuses_kind_check check (kind in (' || lst || '))';
end $$;
