-- La Gran Vuelta · paquete 19: 🚤 CARRERA DE BARQUITOS · INSCRIPCIÓN (creator, 2026-12-09).
-- Se pega una vez en Supabase → SQL Editor → Run. Se puede volver a correr sin romper nada.
-- Por ahora solo la inscripción: un muelle en el globo (junto a Veracruz) donde cualquiera con su @ verificado se apunta.
-- Cada inscrito rema por su país (players.country). Cuando haya `goal` inscritos (100) se arranca la carrera
-- (mismo sistema que la Gran Vuelta: comentarios = km; en cada ciudad se van descartando los últimos). Eso es el paquete 20.
-- Para cambiar la meta:  update barco_cfg set goal = 150;

create table if not exists public.barco_inscritos (
  username text primary key, country text, ts timestamptz not null default now());
create table if not exists public.barco_cfg (
  id int primary key default 1 check (id = 1), goal int not null default 100, started_at timestamptz);
alter table public.barco_inscritos enable row level security;
alter table public.barco_cfg enable row level security;
insert into public.barco_cfg (id) values (1) on conflict (id) do nothing;

create or replace function public.lgv_barco(p_token uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare u text := lower(private.lgv_token_user(p_token)); c barco_cfg;
begin
  select * into c from barco_cfg where id = 1;
  return jsonb_build_object(
    'n', (select count(*) from barco_inscritos), 'goal', c.goal,
    'started', c.started_at is not null,
    'me_in', u is not null and exists (select 1 from barco_inscritos where username = u),
    'countries', coalesce((select jsonb_agg(jsonb_build_array(cc, n) order by n desc, cc) from (
        select coalesce(b.country, p.country) as cc, count(*) as n from barco_inscritos b left join players p on lower(p.username) = b.username
        where coalesce(b.country, p.country) is not null group by 1 order by 2 desc limit 16) x), '[]'::jsonb),
    'last', coalesce((select jsonb_agg(username order by ts desc) from (select username, ts from barco_inscritos order by ts desc limit 12) x), '[]'::jsonb));
end $$;

create or replace function public.lgv_barco_join(p_token uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u text := lower(private.lgv_token_user(p_token));
begin
  if u is null then return jsonb_build_object('error', 'Primero verifica tu @'); end if;
  if (select started_at from barco_cfg where id = 1) is not null then return jsonb_build_object('error', 'La carrera de barquitos ya arrancó'); end if;
  insert into barco_inscritos (username, country)
    values (u, (select country from players where lower(username) = u limit 1))
    on conflict (username) do update set country = coalesce(excluded.country, barco_inscritos.country);
  return public.lgv_barco(p_token);
end $$;

revoke all on function public.lgv_barco(uuid) from public;
revoke all on function public.lgv_barco_join(uuid) from public;
grant execute on function public.lgv_barco(uuid) to anon, authenticated;
grant execute on function public.lgv_barco_join(uuid) to anon, authenticated;
