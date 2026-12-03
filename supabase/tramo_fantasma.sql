-- La Gran Vuelta · 👻 fantasmas del ⚡ TRAMO TURBO, guardados en la base de datos.
-- Al terminar un tramo, el juego guarda tu recorrido (carril, salto y velocidad cada 0.1 s, ~900 letras).
--  · 👻 tu récord: tu mejor tramo de siempre, en cualquier celular o compu donde entres verificado.
--  · 👑 el #1 de hoy: el mejor tramo del día, que los demás ven correr a su lado.
-- Es solo visual: no da ni quita minutos. No guarda nada personal, solo el recorrido.
-- Se pega una vez en Supabase → SQL Editor → Run. Se puede volver a correr sin romper nada.

alter table public.tramos add column if not exists ghost text;

-- guardar el recorrido de tu tramo (solo el tuyo, ya cobrado, una vez)
create or replace function public.lgv_tramo_ghost(p_token uuid, p_id uuid, p_ghost text)
returns void language plpgsql security definer set search_path = public as $$
declare u text := lower(private.lgv_token_user(p_token));
begin
  if u is null then return; end if;
  if p_ghost is null or length(p_ghost) > 1000 or p_ghost !~ '^[a-z0-9]*$' then return; end if;
  update tramos set ghost = p_ghost
    where id = p_id and username = u and finished is not null and ghost is null;
end $$;
revoke all on function public.lgv_tramo_ghost(uuid, uuid, text) from public;
grant execute on function public.lgv_tramo_ghost(uuid, uuid, text) to anon, authenticated;

-- los fantasmas: el mejor de hoy y (si mandas tu llave) tu mejor tramo de siempre
drop function if exists public.lgv_ghost_top();
create or replace function public.lgv_ghost_top(p_token uuid default null)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select jsonb_build_object('username', username, 'minutes', minutes, 'ghost', ghost)
    from tramos where day = private.lgv_today() and finished is not null and minutes > 0 and ghost is not null
    order by minutes desc, finished limit 1), '{}'::jsonb)
  || jsonb_build_object('mine', (select jsonb_build_object('minutes', minutes, 'ghost', ghost)
    from tramos where username = lower(private.lgv_token_user(p_token)) and finished is not null and ghost is not null
    order by minutes desc, finished limit 1))
$$;
revoke all on function public.lgv_ghost_top(uuid) from public;
grant execute on function public.lgv_ghost_top(uuid) to anon, authenticated;
