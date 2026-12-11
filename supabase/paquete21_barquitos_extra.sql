-- La Gran Vuelta · paquete 21: 🚤 BARQUITOS EXTRA (creator, 2026-12-11). Va DESPUÉS del 19 y el 20; se puede volver a correr.
-- · El diseño del barco suma mascota (p), estampado de vela (v) y estela (e).
-- · ❤️ likes a los barcos de la flota (uno por persona y barco, no a ti mismo) → «el barco más bonito de la semana».
-- · 👥 tripulación: hasta 2 amigos se suben al barco de un capitán (en la carrera sumarán sus comentarios).
-- · La flota devuelve todos los inscritos (máx 300) con su diseño, país, likes y capitán.

alter table public.barco_inscritos add column if not exists crew_of text;
create table if not exists public.barco_likes (
  voter text not null, target text not null, ts timestamptz not null default now(), primary key (voter, target));
alter table public.barco_likes enable row level security;
create index if not exists barco_likes_target on public.barco_likes (target, ts);

create or replace function public.lgv_barco(p_token uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare u text := lower(private.lgv_token_user(p_token)); c barco_cfg;
begin
  select * into c from barco_cfg where id = 1;
  return jsonb_build_object(
    'n', (select count(*) from barco_inscritos), 'goal', c.goal,
    'started', c.started_at is not null,
    'me', u,
    'me_in', u is not null and exists (select 1 from barco_inscritos where username = u),
    'my_boat', (select boat from barco_inscritos where username = u),
    'my_crew_of', (select crew_of from barco_inscritos where username = u),
    'my_likes', coalesce((select jsonb_agg(target) from barco_likes where voter = u), '[]'::jsonb),
    'countries', coalesce((select jsonb_agg(jsonb_build_array(cc, n) order by n desc, cc) from (
        select coalesce(b.country, p.country) as cc, count(*) as n from barco_inscritos b left join players p on lower(p.username) = b.username
        where coalesce(b.country, p.country) is not null group by 1 order by 2 desc limit 24) x), '[]'::jsonb),
    'last', coalesce((select jsonb_agg(username order by ts desc) from (select username, ts from barco_inscritos order by ts desc limit 12) x), '[]'::jsonb),
    'fleet', coalesce((select jsonb_agg(jsonb_build_object('u', username, 'c', cc, 'b', boat, 'k', crew_of, 'l', l, 'w', w) order by ts desc) from (
        select b.username, b.ts, b.boat, b.crew_of, coalesce(b.country, p.country) as cc,
          (select count(*) from barco_likes x where x.target = b.username) as l,
          (select count(*) from barco_likes x where x.target = b.username and x.ts > now() - interval '7 days') as w
        from barco_inscritos b left join players p on lower(p.username) = b.username
        order by b.ts desc limit 300) x), '[]'::jsonb));
end $$;

create or replace function public.lgv_barco_style(p_token uuid, p_boat jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u text := lower(private.lgv_token_user(p_token));
  t text := p_boat->>'t'; h text := upper(p_boat->>'h'); s text := upper(p_boat->>'s');
  f text := upper(coalesce(p_boat->>'f', '')); n text := btrim(coalesce(p_boat->>'n', ''));
  pe text := coalesce(p_boat->>'p', ''); v text := coalesce(p_boat->>'v', ''); e text := coalesce(p_boat->>'e', '');
begin
  if u is null then return jsonb_build_object('error', 'Primero verifica tu @'); end if;
  if not exists (select 1 from barco_inscritos where username = u) then return jsonb_build_object('error', 'Primero inscríbete en la carrera de barquitos'); end if;
  if t is null or t not in ('velero', 'lancha', 'pirata', 'yate', 'canoa', 'vikingo') then return jsonb_build_object('error', 'Ese tipo de barco no existe'); end if;
  if h is null or h !~ '^#[0-9A-F]{6}$' or s is null or s !~ '^#[0-9A-F]{6}$' then return jsonb_build_object('error', 'Color no válido'); end if;
  if f <> '' and f !~ '^[A-Z]{2}$' and f not in ('PIRATA', 'ARCOIRIS', 'META', 'BLANCA') then return jsonb_build_object('error', 'Bandera no válida'); end if;
  if pe not in ('', 'loro', 'gato', 'perro', 'pulpo', 'tiburon', 'pato') then return jsonb_build_object('error', 'Mascota no válida'); end if;
  if v not in ('', 'rayas', 'estrellas', 'calavera', 'llamas', 'corazones') then return jsonb_build_object('error', 'Estampado no válido'); end if;
  if e not in ('', 'burbujas', 'fuego', 'arcoiris', 'chispas') then return jsonb_build_object('error', 'Estela no válida'); end if;
  n := regexp_replace(n, '[<>&"\\]', '', 'g');
  if char_length(n) > 20 then n := left(n, 20); end if;
  update barco_inscritos set boat = jsonb_strip_nulls(jsonb_build_object('t', t, 'h', h, 's', s, 'f', nullif(f, ''), 'n', nullif(n, ''),
    'p', nullif(pe, ''), 'v', nullif(v, ''), 'e', nullif(e, ''))) where username = u;
  return public.lgv_barco(p_token);
end $$;

create or replace function public.lgv_barco_like(p_token uuid, p_target text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u text := lower(private.lgv_token_user(p_token)); tg text := lower(btrim(coalesce(p_target, '')));
begin
  if u is null then return jsonb_build_object('error', 'Primero verifica tu @'); end if;
  if tg = u then return jsonb_build_object('error', 'No puedes darte like a ti mismo 😄'); end if;
  if not exists (select 1 from barco_inscritos where username = tg) then return jsonb_build_object('error', 'Ese barco no existe'); end if;
  if exists (select 1 from barco_likes where voter = u and target = tg) then delete from barco_likes where voter = u and target = tg;
  else
    if (select count(*) from barco_likes where voter = u and ts > now() - interval '1 day') >= 60 then return jsonb_build_object('error', 'Muchos likes por hoy, vuelve mañana'); end if;
    insert into barco_likes (voter, target) values (u, tg);
  end if;
  return public.lgv_barco(p_token);
end $$;

create or replace function public.lgv_barco_crew(p_token uuid, p_captain text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u text := lower(private.lgv_token_user(p_token)); cap text := nullif(lower(btrim(coalesce(p_captain, ''))), '');
begin
  if u is null then return jsonb_build_object('error', 'Primero verifica tu @'); end if;
  if not exists (select 1 from barco_inscritos where username = u) then return jsonb_build_object('error', 'Primero inscríbete en la carrera de barquitos'); end if;
  if (select started_at from barco_cfg where id = 1) is not null then return jsonb_build_object('error', 'La carrera ya arrancó: la tripulación ya no se puede cambiar'); end if;
  if cap is null then update barco_inscritos set crew_of = null where username = u; return public.lgv_barco(p_token); end if;
  if cap = u then return jsonb_build_object('error', 'Ese barco ya es el tuyo'); end if;
  if not exists (select 1 from barco_inscritos where username = cap) then return jsonb_build_object('error', 'Ese capitán no está inscrito'); end if;
  if (select crew_of from barco_inscritos where username = cap) is not null then return jsonb_build_object('error', 'Esa persona va de tripulante en otro barco'); end if;
  if exists (select 1 from barco_inscritos where crew_of = u) then return jsonb_build_object('error', 'Tú ya eres capitán con tripulación'); end if;
  if (select count(*) from barco_inscritos where crew_of = cap and username <> u) >= 2 then return jsonb_build_object('error', 'Ese barco ya va lleno (capitán + 2)'); end if;
  update barco_inscritos set crew_of = cap where username = u;
  return public.lgv_barco(p_token);
end $$;

revoke all on function public.lgv_barco(uuid) from public;
revoke all on function public.lgv_barco_style(uuid, jsonb) from public;
revoke all on function public.lgv_barco_like(uuid, text) from public;
revoke all on function public.lgv_barco_crew(uuid, text) from public;
grant execute on function public.lgv_barco(uuid) to anon, authenticated;
grant execute on function public.lgv_barco_style(uuid, jsonb) to anon, authenticated;
grant execute on function public.lgv_barco_like(uuid, text) to anon, authenticated;
grant execute on function public.lgv_barco_crew(uuid, text) to anon, authenticated;
