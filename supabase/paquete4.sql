-- La Gran Vuelta · paquete 4: 🎨 personaliza tu corredor (cabeza, playera, gorro, estela y bandera que se desbloquean jugando).
-- Las cabezas se desbloquean con horas corriendo: eso lo revisa la página con los datos de la carrera.
-- La tabla de países usa lgv_countries() de paquete1.sql. Se pega una vez en Supabase → SQL Editor → Run.
-- Se puede volver a correr sin romper nada.

alter table public.players add column if not exists look jsonb;

-- guardar tu look. Lo que se gana con latas se revisa aquí (las latas que has ganado en total);
-- lo que se gana con medallas, rachas o el Fantasma lo revisa la página con los datos de la carrera.
create or replace function public.lgv_set_look(p_token uuid, p_look jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  u text := lower(private.lgv_token_user(p_token));
  sh text := coalesce(p_look->>'s', 'auto'); hat text := coalesce(p_look->>'h', 'auto'); tr text := coalesce(p_look->>'t', 'nada');
  fl boolean := coalesce((p_look->>'f')::boolean, false); hd text := coalesce(p_look->>'c', 'auto'); c int;
begin
  if u is null then raise exception 'Verifica tu @ primero'; end if;
  if sh not in ('auto', 'rojo', 'azul', 'verde', 'morado', 'naranja', 'rosa', 'negro', 'oro')
     or hat not in ('auto', 'nada', 'gorra', 'cinta', 'sombrero', 'aureola', 'corona')
     or tr not in ('nada', 'chispas', 'fuego', 'arcoiris', 'estrellas')
     or hd not in ('auto', 'sorpresa', 'gato', 'perro', 'rana', 'panda', 'robot', 'zorro', 'alien', 'calabaza', 'calavera', 'unicornio', 'dragon') then
    raise exception 'Esa opción no existe'; end if;
  c := (select count(*) from energy_cans where username = u);
  if (sh in ('morado', 'naranja') and c < 3) or (sh in ('rosa', 'negro') and c < 10) or (hat = 'cinta' and c < 3)
     or (tr = 'chispas' and c < 5) or (tr = 'arcoiris' and c < 15) then
    raise exception 'Aún no lo desbloqueas: junta más latas'; end if;
  insert into players (username, verified_at, look) values (u, now(), jsonb_build_object('s', sh, 'c', hd, 'h', hat, 't', tr, 'f', fl))
    on conflict (username) do update set look = excluded.look;
  return jsonb_build_object('ok', true, 'look', jsonb_build_object('s', sh, 'c', hd, 'h', hat, 't', tr, 'f', fl));
end $$;

-- tu look y cuántas latas has ganado en total (para saber qué tienes desbloqueado)
create or replace function public.lgv_my_look(p_token uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  with me as (select lower(private.lgv_token_user(p_token)) as u)
  select jsonb_build_object('look', (select look from players, me where username = me.u),
    'cans', (select count(*) from energy_cans, me where username = me.u))
$$;

-- el look de todos (para verlos así en el globo)
create or replace function public.lgv_looks()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select jsonb_object_agg(username, look) from players where look is not null), '{}'::jsonb)
$$;

do $$ declare f text; begin
  foreach f in array array['lgv_set_look(uuid, jsonb)', 'lgv_my_look(uuid)', 'lgv_looks()'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
end $$;
