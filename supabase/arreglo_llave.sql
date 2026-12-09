-- La Gran Vuelta · ARREGLO DE SEGURIDAD de la llave (pegar una vez en Supabase → SQL Editor → Run)
-- Antes: si alguien pedía un código para un @ que ya tenía uno pendiente, el servidor le devolvía
-- EL MISMO claim (mismo id). Ese id es la llave del jugador cuando se verifica: cualquiera podía
-- pedir código para @otro, esperar a que @otro comentara, y entrar como @otro.
-- Ahora: cada petición recibe su propio claim (su id y su código). Solo el navegador que lo pidió lo conoce.

create or replace function public.start_claim(p_username text)
returns table (claim_id uuid, claim_code text, claim_user text)
language plpgsql security definer set search_path = public as $$
declare
  u text := lower(regexp_replace(trim(coalesce(p_username, '')), '^@+', ''));
  abc text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  c text;
begin
  if u !~ '^[a-z0-9._]{1,30}$' then
    raise exception 'Ese @ no parece válido';
  end if;
  update claims set status = 'expired' where status = 'pending' and created_at < now() - interval '2 hours';
  if (select count(*) from claims where created_at > now() - interval '1 minute') > 60 then
    raise exception 'Muchas personas a la vez, intenta en un minuto';
  end if;
  if (select count(*) from claims where username = u and status = 'pending' and created_at > now() - interval '10 minutes') >= 6 then
    raise exception 'Pediste muchos códigos, espera unos minutos';
  end if;
  loop
    c := 'GV-' || (select string_agg(substr(abc, 1 + floor(random() * length(abc))::int, 1), '') from generate_series(1, 4));
    exit when not exists (select 1 from claims where code = c);
  end loop;
  return query insert into claims (username, code) values (u, c) returning claims.id, claims.code, claims.username;
end $$;

revoke all on function public.start_claim(text) from public;
grant execute on function public.start_claim(text) to anon, authenticated;
