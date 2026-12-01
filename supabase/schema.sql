-- La Gran Vuelta: verificar que un @ es de quien dice, con un código comentado en Instagram.
-- Se pega una vez en Supabase → SQL Editor → Run.

create extension if not exists pgcrypto;

-- códigos pedidos desde el globo
create table if not exists public.claims (
  id          uuid primary key default gen_random_uuid(),
  username    text not null,
  code        text not null unique,
  status      text not null default 'pending' check (status in ('pending', 'verified', 'expired')),
  created_at  timestamptz not null default now(),
  verified_at timestamptz,
  comment_id  text
);
create index if not exists claims_pending on public.claims (status, created_at);

-- jugadores ya verificados (base para equipos, ánimos y racha más adelante)
create table if not exists public.players (
  username    text primary key,
  verified_at timestamptz not null default now()
);

-- nadie de fuera toca las tablas directamente: solo a través de las dos funciones de abajo
alter table public.claims  enable row level security;
alter table public.players enable row level security;

-- pedir un código para un @
create or replace function public.start_claim(p_username text)
returns table (claim_id uuid, claim_code text, claim_user text)
language plpgsql security definer set search_path = public as $$
declare
  u text := lower(regexp_replace(trim(coalesce(p_username, '')), '^@+', ''));
  abc text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   -- sin 0/O ni 1/I para que no se confundan
  c text;
begin
  if u !~ '^[a-z0-9._]{1,30}$' then
    raise exception 'Ese @ no parece válido';
  end if;
  update claims set status = 'expired' where status = 'pending' and created_at < now() - interval '2 hours';
  if (select count(*) from claims where created_at > now() - interval '1 minute') > 60 then
    raise exception 'Muchas personas a la vez, intenta en un minuto';
  end if;
  -- si ya pidió uno hace poco, le damos el mismo (así no se confunde con varios códigos)
  return query select cl.id, cl.code, cl.username from claims cl
    where cl.username = u and cl.status = 'pending' and cl.created_at > now() - interval '2 hours'
    order by cl.created_at desc limit 1;
  if found then return; end if;
  loop
    c := 'GV-' || (select string_agg(substr(abc, 1 + floor(random() * length(abc))::int, 1), '') from generate_series(1, 4));
    exit when not exists (select 1 from claims where code = c);
  end loop;
  return query insert into claims (username, code) values (u, c) returning claims.id, claims.code, claims.username;
end $$;

-- ¿ya se verificó?
create or replace function public.claim_status(p_id uuid)
returns table (claim_status text, claim_user text)
language sql security definer set search_path = public as $$
  select status, username from claims where id = p_id
$$;

revoke all on function public.start_claim(text) from public;
revoke all on function public.claim_status(uuid) from public;
grant execute on function public.start_claim(text) to anon, authenticated;
grant execute on function public.claim_status(uuid) to anon, authenticated;

-- lista pública de jugadores verificados (el globo los dibuja aunque aún no estén en el conteo)
create or replace function public.list_players()
returns table (username text, verified_at timestamptz)
language sql security definer set search_path = public as $$
  select username, verified_at from players order by verified_at
$$;
revoke all on function public.list_players() from public, anon, authenticated;
grant execute on function public.list_players() to anon, authenticated;

-- secreto del cron: se genera dentro de la base de datos y nunca sale de ella
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
create table if not exists private.config (key text primary key, value text not null);
insert into private.config (key, value) values ('cron_secret', encode(gen_random_bytes(24), 'hex'))
  on conflict (key) do nothing;
create or replace function public.check_cron_secret(s text) returns boolean
language sql security definer set search_path = private as $$
  select exists (select 1 from private.config where key = 'cron_secret' and value = s)
$$;
revoke all on function public.check_cron_secret(text) from public, anon, authenticated;
grant execute on function public.check_cron_secret(text) to service_role;

-- revisar comentarios cada minuto, solo si alguien está esperando
create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.unschedule('lgv-verify') where exists (select 1 from cron.job where jobname = 'lgv-verify');
select cron.schedule('lgv-verify', '* * * * *', $cron$
  select net.http_post(
    url     := 'https://ayrdeqoxgblezlfhjnlf.supabase.co/functions/v1/verify-codes',
    headers := jsonb_build_object('Content-Type', 'application/json',
                                  'x-cron-secret', (select value from private.config where key = 'cron_secret')),
    body    := '{}'::jsonb)
  where exists (select 1 from public.claims where status = 'pending' and created_at > now() - interval '2 hours');
$cron$);

-- ---------------------------------------------------------------- every Instagram comment (migration ig_comments_store)
-- public.ig_comments(id pk, post_id, username, ts, saved_at), RLS on with no policies.
-- private.config 'ingest_secret' (also GitHub secret LGV_INGEST_SECRET) guards:
--   lgv_ingest(s, rows jsonb)        insert ... on conflict (id) do nothing
--   lgv_prune(s, p_post, keep jsonb)  after a complete read, delete what Instagram no longer has
--   lgv_export(s)                     {rows: [[username, post_id, epoch]], newest: {post_id: ts}}

-- ---------------------------------------------------------------- ⚡ energy on the website (migration energy_checkin_invites_polls)
-- bonuses(username, kind checkin|invite|invited|vote, ref, hours, ts) unique(username, kind, ref) -> exported by lgv_export as 'bonus'
-- polls(id, question, options jsonb, open), votes(poll_id, username, option)
-- token = id of the verified claim (kept in the browser as lgv_token)
--   lgv_me(token)  lgv_checkin(token) (+1 h, day 3+ +2 h, day 7+ +3 h, one per day in Mexico City time)
--   lgv_invite(token, ref) (+2 h each, friend verified < 1 day ago, once)   lgv_poll(token)   lgv_vote(token, poll, option) (+30 min)
-- open a poll:  insert into polls (id, question, options, open) values ('ep05', '¿...?', '["A","B","C"]', true);
