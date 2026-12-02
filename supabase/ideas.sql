-- La Gran Vuelta · 💡 Buzón de ideas: los jugadores proponen cosas para el juego y los demás votan.
-- Se pega una vez en Supabase → SQL Editor → Run. Se puede volver a correr sin romper nada.
--
-- Reglas:
--   Ver la lista: cualquiera. Proponer y votar: solo jugadores verificados (su token del navegador).
--   Cada quien vota una vez por idea (tocar otra vez quita el voto). Máximo 3 ideas por persona al día.
--   Texto de 8 a 180 caracteres.
--
-- Para marcar una idea (lo hace el creador):
--   update public.ideas set status = 'haciendo' where id = 12;   -- ⚙️ en proceso
--   update public.ideas set status = 'hecha'    where id = 12;   -- ✅ ya está en el juego
--   update public.ideas set status = 'oculta'   where id = 12;   -- no se muestra (spam, repetida…)

create table if not exists public.ideas (
  id          bigserial primary key,
  username    text        not null,
  text        text        not null check (char_length(text) between 8 and 180),
  status      text        not null default 'nueva' check (status in ('nueva', 'haciendo', 'hecha', 'oculta')),
  created_at  timestamptz not null default now()
);
create table if not exists public.idea_votes (
  idea_id   bigint not null references public.ideas (id) on delete cascade,
  username  text   not null,
  ts        timestamptz not null default now(),
  primary key (idea_id, username)
);
alter table public.ideas      enable row level security;
alter table public.idea_votes enable row level security;

create schema if not exists private;
create or replace function private.lgv_token_user(p_token uuid) returns text
language sql stable security definer set search_path = public as $$
  select username from claims where id = p_token and status = 'verified'
$$;
revoke all on function private.lgv_token_user(uuid) from public, anon, authenticated;

-- la lista: primero las que se están haciendo, luego por votos; las hechas al final
create or replace function public.lgv_ideas(p_token uuid default null)
returns jsonb language sql stable security definer set search_path = public as $$
  with me as (select case when p_token is null then null else private.lgv_token_user(p_token) end as u)
  select coalesce(jsonb_agg(row_to_json(x) order by x.ord, x.votes desc, x.id), '[]'::jsonb) from (
    select i.id, i.username, i.text, i.status,
           (select count(*) from idea_votes v where v.idea_id = i.id) as votes,
           exists (select 1 from idea_votes v, me where v.idea_id = i.id and v.username = me.u) as mine,
           case i.status when 'haciendo' then 0 when 'nueva' then 1 else 2 end as ord
    from ideas i where i.status <> 'oculta'
    order by ord, votes desc, i.id limit 60) x
$$;

-- proponer una idea (cuenta como su primer voto)
create or replace function public.lgv_idea_add(p_token uuid, p_text text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  u  text := private.lgv_token_user(p_token);
  t  text := regexp_replace(trim(coalesce(p_text, '')), '\s+', ' ', 'g');
  nid bigint;
begin
  if u is null then raise exception 'Verifica tu @ primero'; end if;
  if char_length(t) < 8 then raise exception 'Escribe un poquito más (mínimo 8 letras)'; end if;
  if char_length(t) > 180 then raise exception 'Muy largo: máximo 180 letras'; end if;
  if (select count(*) from ideas where username = u and created_at > now() - interval '1 day') >= 3 then
    raise exception 'Ya mandaste 3 ideas hoy, mañana puedes mandar más';
  end if;
  insert into ideas (username, text) values (u, t) returning id into nid;
  insert into idea_votes (idea_id, username) values (nid, u) on conflict do nothing;
  return jsonb_build_object('id', nid);
end $$;

-- votar / quitar el voto
create or replace function public.lgv_idea_vote(p_token uuid, p_idea bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  u text := private.lgv_token_user(p_token);
begin
  if u is null then raise exception 'Verifica tu @ primero'; end if;
  if not exists (select 1 from ideas where id = p_idea and status in ('nueva', 'haciendo')) then raise exception 'Esa idea ya no recibe votos'; end if;
  if exists (select 1 from idea_votes where idea_id = p_idea and username = u) then
    delete from idea_votes where idea_id = p_idea and username = u;
    return jsonb_build_object('voted', false);
  end if;
  insert into idea_votes (idea_id, username) values (p_idea, u);
  return jsonb_build_object('voted', true);
end $$;

revoke all on function public.lgv_ideas(uuid)             from public;
revoke all on function public.lgv_idea_add(uuid, text)    from public;
revoke all on function public.lgv_idea_vote(uuid, bigint) from public;
grant execute on function public.lgv_ideas(uuid)             to anon, authenticated;
grant execute on function public.lgv_idea_add(uuid, text)    to anon, authenticated;
grant execute on function public.lgv_idea_vote(uuid, bigint) to anon, authenticated;
