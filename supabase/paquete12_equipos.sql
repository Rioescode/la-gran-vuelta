-- La Gran Vuelta · paquete 12: 🤝 EQUIPOS con color propio.
-- Se pega una vez en Supabase → SQL Editor → Run. Se puede volver a correr sin romper nada. Necesita paquete8.sql antes.
--   · quien creó un equipo puede cambiarle el color (lgv_crew_color)
--   · dos equipos no pueden tener el mismo color (al crear y al cambiar)

create or replace function public.lgv_crew_color(p_token uuid, p_color text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u text := lower(private.lgv_token_user(p_token)); c text; col text := lower(coalesce(p_color, ''));
begin
  if u is null then raise exception 'Verifica tu @ primero'; end if;
  if col !~ '^#[0-9a-f]{6}$' then raise exception 'Color no válido'; end if;
  select code into c from crews where owner = u;
  if c is null then raise exception 'Solo quien creó el equipo puede cambiar el color'; end if;
  if exists (select 1 from crews where lower(color) = col and code <> c) then raise exception 'Ese color ya lo usa otro equipo'; end if;
  update crews set color = col where code = c;
  return jsonb_build_object('ok', true, 'code', c, 'color', col);
end $$;

create or replace function public.lgv_crew_create(p_token uuid, p_name text, p_color text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare u text := lower(private.lgv_token_user(p_token)); n text := btrim(coalesce(p_name, '')); c text;
begin
  if u is null then raise exception 'Verifica tu @ primero'; end if;
  if length(n) not between 3 and 20 then raise exception 'El nombre debe tener de 3 a 20 letras'; end if;
  if n ~* '(https?:|www\.|\.com)' then raise exception 'Sin links en el nombre'; end if;
  if coalesce(p_color, '') !~ '^#[0-9a-fA-F]{6}$' then raise exception 'Color no válido'; end if;
  if exists (select 1 from crews where lower(color) = lower(p_color)) then raise exception 'Ese color ya lo usa otro equipo: elige otro'; end if;
  if exists (select 1 from crew_members where username = u) then raise exception 'Ya estás en un equipo: sal primero'; end if;
  loop
    c := upper(substr(md5(random()::text), 1, 5));
    exit when not exists (select 1 from crews where code = c);
  end loop;
  insert into crews (code, name, color, owner) values (c, n, lower(p_color), u);
  insert into crew_members (username, code) values (u, c);
  return jsonb_build_object('ok', true, 'code', c);
end $$;

revoke all on function public.lgv_crew_color(uuid, text) from public;
grant execute on function public.lgv_crew_color(uuid, text) to anon, authenticated;
revoke all on function public.lgv_crew_create(uuid, text, text) from public;
grant execute on function public.lgv_crew_create(uuid, text, text) to anon, authenticated;
