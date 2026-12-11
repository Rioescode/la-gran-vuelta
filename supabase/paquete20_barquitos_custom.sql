-- La Gran Vuelta · paquete 20: 🚤 BARQUITOS PERSONALIZABLES (creator, 2026-12-11).
-- Se pega una vez en Supabase → SQL Editor → Run, DESPUÉS del paquete 19. Se puede volver a correr sin romper nada.
-- Cada inscrito diseña su barco: tipo (velero, lancha, pirata, yate, canoa, vikingo), color del casco,
-- color de la vela, bandera (su país, cualquier país o una especial) y nombre del barco.
-- Se guarda en barco_inscritos.boat como jsonb: {"t":"velero","h":"#E8243C","s":"#FFFFFF","f":"MX","n":"La Chancla"}

alter table public.barco_inscritos add column if not exists boat jsonb;

create or replace function public.lgv_barco(p_token uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare u text := lower(private.lgv_token_user(p_token)); c barco_cfg;
begin
  select * into c from barco_cfg where id = 1;
  return jsonb_build_object(
    'n', (select count(*) from barco_inscritos), 'goal', c.goal,
    'started', c.started_at is not null,
    'me_in', u is not null and exists (select 1 from barco_inscritos where username = u),
    'my_boat', (select boat from barco_inscritos where username = u),
    'countries', coalesce((select jsonb_agg(jsonb_build_array(cc, n) order by n desc, cc) from (
        select coalesce(b.country, p.country) as cc, count(*) as n from barco_inscritos b left join players p on lower(p.username) = b.username
        where coalesce(b.country, p.country) is not null group by 1 order by 2 desc limit 16) x), '[]'::jsonb),
    'last', coalesce((select jsonb_agg(username order by ts desc) from (select username, ts from barco_inscritos order by ts desc limit 12) x), '[]'::jsonb),
    -- la flota: los últimos 30 barcos, con su diseño y país
    'fleet', coalesce((select jsonb_agg(jsonb_build_object('u', username, 'c', cc, 'b', boat) order by ts desc) from (
        select b.username, b.ts, b.boat, coalesce(b.country, p.country) as cc
        from barco_inscritos b left join players p on lower(p.username) = b.username
        order by b.ts desc limit 30) x), '[]'::jsonb));
end $$;

create or replace function public.lgv_barco_style(p_token uuid, p_boat jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u text := lower(private.lgv_token_user(p_token));
  t text := p_boat->>'t'; h text := upper(p_boat->>'h'); s text := upper(p_boat->>'s');
  f text := upper(coalesce(p_boat->>'f', '')); n text := btrim(coalesce(p_boat->>'n', ''));
begin
  if u is null then return jsonb_build_object('error', 'Primero verifica tu @'); end if;
  if not exists (select 1 from barco_inscritos where username = u) then return jsonb_build_object('error', 'Primero inscríbete en la carrera de barquitos'); end if;
  if t is null or t not in ('velero', 'lancha', 'pirata', 'yate', 'canoa', 'vikingo') then return jsonb_build_object('error', 'Ese tipo de barco no existe'); end if;
  if h is null or h !~ '^#[0-9A-F]{6}$' or s is null or s !~ '^#[0-9A-F]{6}$' then return jsonb_build_object('error', 'Color no válido'); end if;
  if f <> '' and f !~ '^[A-Z]{2}$' and f not in ('PIRATA', 'ARCOIRIS', 'META', 'BLANCA') then return jsonb_build_object('error', 'Bandera no válida'); end if;
  n := regexp_replace(n, '[<>&"\\]', '', 'g');
  if char_length(n) > 20 then n := left(n, 20); end if;
  update barco_inscritos set boat = jsonb_build_object('t', t, 'h', h, 's', s, 'f', nullif(f, ''), 'n', nullif(n, '')) where username = u;
  return public.lgv_barco(p_token);
end $$;

revoke all on function public.lgv_barco(uuid) from public;
revoke all on function public.lgv_barco_style(uuid, jsonb) from public;
grant execute on function public.lgv_barco(uuid) to anon, authenticated;
grant execute on function public.lgv_barco_style(uuid, jsonb) to anon, authenticated;
