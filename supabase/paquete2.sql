-- La Gran Vuelta · paquete 2: 🔥 rachas, 🥫 meta de toda la comunidad, 😂 reacciones en vivo.
-- Necesita antes paquete1.sql. Se pega una vez en Supabase → SQL Editor → Run. Se puede volver a correr sin romper nada.

alter table public.rewards drop constraint if exists rewards_kind_check;
alter table public.rewards add constraint rewards_kind_check check (kind in ('reto', 'ruleta', 'oro', 'mision', 'racha'));

-- 🔥 rachas (días seguidos recargando): 3 días = una lata · 7 días = medalla de racha · 30 días = turbo especial de 3 horas.
-- Si fallas un día, la racha vuelve a cero y puedes ganarlas otra vez.
create or replace function public.lgv_racha(p_token uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  u text := lower(private.lgv_token_user(p_token));
  st int; since date; got jsonb := '[]'::jsonb; m int;
begin
  if u is null then raise exception 'Verifica tu @ primero'; end if;
  perform pg_advisory_xact_lock(hashtext('lgv_racha_' || u));
  st := private.lgv_streak(u);
  since := private.lgv_today() - greatest(st - 1, 0);
  foreach m in array array[3, 7, 30] loop
    if st >= m and not exists (select 1 from rewards where username = u and kind = 'racha' and ref = m || '@' || since) then
      insert into rewards (username, kind, ref, prize, minutes)
        values (u, 'racha', m || '@' || since, case m when 3 then 'lata' when 7 then 'medalla' else 'turbo' end, case m when 30 then 180 else 0 end);
      begin
        if m = 3 then insert into energy_cans (username, source) values (u, 'regalo'); end if;
        if m = 30 then perform private.lgv_add_boost(u, 'oro', 180); end if;
        got := got || to_jsonb(m);
      end;
    end if;
  end loop;
  return jsonb_build_object('ok', true, 'streak', st, 'new', got,
    'medals', (select count(*) from rewards where username = u and kind = 'racha' and prize = 'medalla'),
    'have', coalesce((select jsonb_agg(split_part(ref, '@', 1)::int) from rewards where username = u and kind = 'racha' and split_part(ref, '@', 2) = since::text), '[]'::jsonb));
end $$;

-- 🏅 medallas de racha de todos (para la ficha)
create or replace function public.lgv_racha_medals()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select jsonb_object_agg(username, n) from (select username, count(*) as n from rewards where kind = 'racha' and prize = 'medalla' group by username) x), '{}'::jsonb)
$$;

-- 🥫 meta de la semana (lunes a domingo, hora de CDMX): latas que gana toda la comunidad. Si se llega, TURBO para todos el domingo 6 a 8 pm.
insert into private.config (key, value) values ('goal_cans', '1000') on conflict (key) do nothing;
create or replace function public.lgv_goal(s text default null)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'week', date_trunc('week', private.lgv_today())::date,
    'count', (select count(*) from energy_cans where day >= date_trunc('week', private.lgv_today())::date),
    'goal', coalesce((select value::int from private.config where key = 'goal_cans'), 1000))
$$;

-- 😂 reacciones en vivo sobre los corredores (las ven todos los que tienen la página abierta)
create table if not exists public.reactions (
  id bigserial primary key, to_user text not null, from_user text not null, emoji text not null, ts timestamptz not null default now());
create index if not exists reactions_ts on public.reactions (ts);
alter table public.reactions enable row level security;
create or replace function public.lgv_react(p_token uuid, p_to text, p_emoji text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u text := lower(private.lgv_token_user(p_token)); t text := lower(regexp_replace(trim(coalesce(p_to, '')), '^@+', ''));
begin
  if u is null then raise exception 'Verifica tu @ primero'; end if;
  if t !~ '^[a-z0-9._]{1,30}$' then raise exception 'Ese corredor no existe'; end if;
  if p_emoji not in ('🔥', '😂', '💨', '👏', '😱', '❤️') then raise exception 'Esa reacción no existe'; end if;
  if (select count(*) from reactions where from_user = u and ts > now() - interval '1 minute') >= 20 then
    raise exception 'Muchas reacciones seguidas: espera un poco'; end if;
  insert into reactions (to_user, from_user, emoji) values (t, u, p_emoji);
  delete from reactions where ts < now() - interval '1 day';
  return jsonb_build_object('ok', true);
end $$;
create or replace function public.lgv_reactions(p_after bigint default 0)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select jsonb_agg(jsonb_build_array(id, to_user, from_user, emoji) order by id) from (
    select * from reactions where id > coalesce(p_after, 0) and ts > now() - interval '40 seconds' order by id desc limit 60) x), '[]'::jsonb)
$$;

do $$ declare f text; begin
  foreach f in array array['lgv_racha(uuid)', 'lgv_racha_medals()', 'lgv_goal(text)', 'lgv_react(uuid, text, text)', 'lgv_reactions(bigint)'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
end $$;
