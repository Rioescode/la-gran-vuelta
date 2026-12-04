-- La Gran Vuelta · paquete 8: 🤝 comunidad.
-- Se pega una vez en Supabase → SQL Editor → Run. Se puede volver a correr sin romper nada.
--
--   💬 Muro de cada ciudad: al pasar por un lugar dejas un mensaje corto (máx. 80 letras, sin links) para los que vienen atrás.
--      1 mensaje por persona y lugar (puedes cambiarlo). Para borrar uno feo: delete from wall_msgs where id = ...;
--   🤝 Equipos: hasta 5 corredores. Uno lo crea (nombre + color) y comparte su código; sus km de la semana se suman (lo cuenta la web).
--   🛟 Rescate: 1 al día por persona. Le regalas 1 hora a alguien que va caminando sin horas (no te cuesta nada).
--      Cada quien puede recibir hasta 3 rescates al día. La hora llega por bonuses (kind 'rescate'), como las demás.

-- 💬 muro
create table if not exists public.wall_msgs (
  id bigserial primary key,
  place text not null,
  username text not null,
  msg text not null,
  ts timestamptz not null default now(),
  unique (place, username)
);
alter table public.wall_msgs enable row level security;

create or replace function public.lgv_wall_post(p_token uuid, p_place text, p_msg text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u text := lower(private.lgv_token_user(p_token)); m text := btrim(regexp_replace(coalesce(p_msg, ''), '\s+', ' ', 'g'));
begin
  if u is null then raise exception 'Verifica tu @ primero'; end if;
  if length(coalesce(p_place, '')) not between 2 and 40 then raise exception 'Ese lugar no existe'; end if;
  if length(m) < 1 then raise exception 'Escribe algo'; end if;
  if length(m) > 80 then raise exception 'Máximo 80 letras'; end if;
  if m ~* '(https?:|www\.|\.com|\.net|@[a-z0-9_.]{3,})' then raise exception 'Sin links ni @ en el muro'; end if;
  insert into wall_msgs (place, username, msg) values (upper(p_place), u, m)
    on conflict (place, username) do update set msg = excluded.msg, ts = now();
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.lgv_wall(p_place text)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select jsonb_agg(jsonb_build_array(username, msg, extract(epoch from ts)::bigint) order by ts desc)
    from (select * from wall_msgs where place = upper(p_place) order by ts desc limit 40) w), '[]'::jsonb)
$$;

-- 🤝 equipos
create table if not exists public.crews (
  code text primary key,
  name text not null,
  color text not null,
  owner text not null,
  created timestamptz not null default now()
);
create table if not exists public.crew_members (
  username text primary key,
  code text not null references public.crews(code) on delete cascade,
  joined timestamptz not null default now()
);
alter table public.crews enable row level security;
alter table public.crew_members enable row level security;

create or replace function public.lgv_crew_create(p_token uuid, p_name text, p_color text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u text := lower(private.lgv_token_user(p_token)); n text := btrim(coalesce(p_name, '')); c text;
begin
  if u is null then raise exception 'Verifica tu @ primero'; end if;
  if length(n) not between 3 and 20 then raise exception 'El nombre debe tener de 3 a 20 letras'; end if;
  if n ~* '(https?:|www\.|\.com)' then raise exception 'Sin links en el nombre'; end if;
  if coalesce(p_color, '') !~ '^#[0-9a-fA-F]{6}$' then raise exception 'Color no válido'; end if;
  if exists (select 1 from crew_members where username = u) then raise exception 'Ya estás en un equipo: sal primero'; end if;
  loop
    c := upper(substr(md5(random()::text), 1, 5));
    exit when not exists (select 1 from crews where code = c);
  end loop;
  insert into crews (code, name, color, owner) values (c, n, lower(p_color), u);
  insert into crew_members (username, code) values (u, c);
  return jsonb_build_object('ok', true, 'code', c);
end $$;

create or replace function public.lgv_crew_join(p_token uuid, p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u text := lower(private.lgv_token_user(p_token)); c text := upper(btrim(coalesce(p_code, '')));
begin
  if u is null then raise exception 'Verifica tu @ primero'; end if;
  perform pg_advisory_xact_lock(hashtext('lgv_crew_' || c));
  if not exists (select 1 from crews where code = c) then raise exception 'Ese equipo no existe'; end if;
  if exists (select 1 from crew_members where username = u) then raise exception 'Ya estás en un equipo: sal primero'; end if;
  if (select count(*) from crew_members where code = c) >= 5 then raise exception 'Ese equipo ya está lleno (5)'; end if;
  insert into crew_members (username, code) values (u, c);
  return jsonb_build_object('ok', true, 'code', c);
end $$;

create or replace function public.lgv_crew_leave(p_token uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u text := lower(private.lgv_token_user(p_token)); c text;
begin
  if u is null then raise exception 'Verifica tu @ primero'; end if;
  delete from crew_members where username = u returning code into c;
  if c is not null and not exists (select 1 from crew_members where code = c) then delete from crews where code = c; end if;
  return jsonb_build_object('ok', true);
end $$;

-- todos los equipos: { code: { name, color, members: [@...] } }
create or replace function public.lgv_crews()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select jsonb_object_agg(c.code, jsonb_build_object('name', c.name, 'color', c.color,
      'members', (select jsonb_agg(m.username order by m.joined) from crew_members m where m.code = c.code)))
    from crews c), '{}'::jsonb)
$$;

-- 🛟 rescate
create table if not exists public.rescues (
  id bigserial primary key,
  giver text not null,
  target text not null,
  day date not null default private.lgv_today(),
  ts timestamptz not null default now(),
  unique (giver, day)
);
alter table public.rescues enable row level security;

create or replace function public.lgv_rescue(p_token uuid, p_target text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u text := lower(private.lgv_token_user(p_token)); t text := lower(btrim(coalesce(p_target, '')));
begin
  if u is null then raise exception 'Verifica tu @ primero'; end if;
  if t = '' or t = u then raise exception 'No te puedes rescatar a ti'; end if;
  perform pg_advisory_xact_lock(hashtext('lgv_rescue_' || t));
  if exists (select 1 from rescues where giver = u and day = private.lgv_today()) then raise exception 'Ya rescataste a alguien hoy. Mañana puedes otra vez'; end if;
  if (select count(*) from rescues where target = t and day = private.lgv_today()) >= 3 then raise exception 'Ya lo rescataron 3 veces hoy'; end if;
  insert into rescues (giver, target) values (u, t);
  insert into bonuses (username, kind, ref, hours, ts) values (t, 'rescate', u || '@' || private.lgv_today()::text, 1, now())
    on conflict do nothing;
  return jsonb_build_object('ok', true);
end $$;

-- quién te rescató (últimos 3 días) y a cuántos has rescatado tú
create or replace function public.lgv_rescued(p_token uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  with me as (select lower(private.lgv_token_user(p_token)) as u)
  select jsonb_build_object(
    'by', coalesce((select jsonb_agg(jsonb_build_array(giver, extract(epoch from ts)::bigint) order by ts desc) from rescues, me where target = me.u and ts > now() - interval '3 days'), '[]'::jsonb),
    'given', (select count(*) from rescues, me where giver = me.u),
    'today', exists (select 1 from rescues, me where giver = me.u and day = private.lgv_today()))
$$;

revoke all on function public.lgv_wall_post(uuid, text, text) from public;
revoke all on function public.lgv_wall(text) from public;
revoke all on function public.lgv_crew_create(uuid, text, text) from public;
revoke all on function public.lgv_crew_join(uuid, text) from public;
revoke all on function public.lgv_crew_leave(uuid) from public;
revoke all on function public.lgv_crews() from public;
revoke all on function public.lgv_rescue(uuid, text) from public;
revoke all on function public.lgv_rescued(uuid) from public;
grant execute on function public.lgv_wall_post(uuid, text, text) to anon, authenticated;
grant execute on function public.lgv_wall(text) to anon, authenticated;
grant execute on function public.lgv_crew_create(uuid, text, text) to anon, authenticated;
grant execute on function public.lgv_crew_join(uuid, text) to anon, authenticated;
grant execute on function public.lgv_crew_leave(uuid) to anon, authenticated;
grant execute on function public.lgv_crews() to anon, authenticated;
grant execute on function public.lgv_rescue(uuid, text) to anon, authenticated;
grant execute on function public.lgv_rescued(uuid) to anon, authenticated;
