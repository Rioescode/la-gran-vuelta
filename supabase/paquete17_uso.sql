-- La Gran Vuelta · paquete 17: 📊 USO ANÓNIMO (qué partes del juego se usan y cuánto tiempo)
-- Se pega una vez en Supabase → SQL Editor → Run. Se puede volver a correr. Necesita energizantes.sql (private.lgv_today) antes.
--   · tabla public.usage: un código al azar por navegador (NO es el @, NO es el mismo código que el contador de visitas),
--     la pantalla, segundos, cuántas veces entró y el tipo de aparato. Nada más. Se borra sola a los 90 días.
--   · lgv_track(uid, aparato, lista): la página manda lo de cada minuto
--   · lgv_usage_report(clave, días): tu panel privado en lagranvuelta.com/#uso
-- Tu clave del panel (cópiala una vez, no la compartas):
--   select value from private.config where key = 'usage_key';

create table if not exists public.usage (
  id bigserial primary key,
  uid text not null,
  day date not null default private.lgv_today(),
  ev text not null,
  sec int not null default 0,
  n int not null default 0,
  dev text,
  ts timestamptz not null default now()
);
alter table public.usage enable row level security;       -- nadie la lee directo: solo con las funciones de abajo
revoke all on public.usage from anon, authenticated;
create index if not exists usage_day_ev on public.usage (day, ev);
create index if not exists usage_uid_day on public.usage (uid, day);

insert into private.config (key, value) values ('usage_key', encode(gen_random_bytes(12), 'hex'))
  on conflict (key) do nothing;

-- 📥 the page sends one list per minute: [{e: 'correr', s: 55, n: 1}, ...]
create or replace function public.lgv_track(p_uid text, p_dev text, p_items jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare it jsonb; k int := 0;
begin
  if p_uid is null or p_uid !~ '^[a-z0-9-]{8,40}$' or jsonb_typeof(p_items) is distinct from 'array' then return; end if;
  if (select count(*) from usage where uid = p_uid and day = private.lgv_today()) > 3000 then return; end if;   -- (nobody floods it)
  for it in select * from jsonb_array_elements(p_items) loop
    k := k + 1; exit when k > 40;
    if coalesce(it->>'e', '') ~ '^[a-z0-9_:.-]{1,40}$' then
      insert into usage (uid, ev, sec, n, dev) values (p_uid, it->>'e',
        least(greatest(coalesce((it->>'s')::int, 0), 0), 600), least(greatest(coalesce((it->>'n')::int, 0), 0), 100),
        case when p_dev in ('celular', 'computadora', 'tablet') then p_dev end);
    end if;
  end loop;
  if random() < 0.01 then delete from usage where day < private.lgv_today() - 90; end if;   -- 🗑️ kept 90 days, then gone
exception when others then return;
end $$;
revoke all on function public.lgv_track(text, text, jsonb) from public;
grant execute on function public.lgv_track(text, text, jsonb) to anon, authenticated;

-- 📊 your private panel: only with the key
create or replace function public.lgv_usage_report(p_key text, p_days int default 7)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare d0 date := private.lgv_today() - greatest(1, least(coalesce(p_days, 7), 90)) + 1;
begin
  if not exists (select 1 from private.config where key = 'usage_key' and value = p_key) then
    return jsonb_build_object('error', 'Clave incorrecta'); end if;
  return jsonb_build_object(
    'from', d0, 'to', private.lgv_today(),
    'players', (select count(distinct uid) from usage where day >= d0),
    'sections', coalesce((select jsonb_agg(jsonb_build_object('ev', ev, 'users', us, 'opens', op, 'min', mi, 'per', pe) order by mi desc) from (
        select ev, count(distinct uid) us, sum(n) op, round(sum(sec) / 60.0) mi, round(sum(sec) / 60.0 / nullif(count(distinct uid), 0), 1) pe
        from usage where day >= d0 group by ev) s), '[]'::jsonb),
    'days', coalesce((select jsonb_agg(jsonb_build_object('day', day, 'users', us, 'min', mi) order by day) from (
        select day, count(distinct uid) us, round(sum(sec) / 60.0) mi from usage where day >= d0 group by day) s), '[]'::jsonb),
    'back', (select round(100.0 * count(*) filter (where nd > 1) / nullif(count(*), 0)) from (
        select uid, count(distinct day) nd from usage where day >= d0 group by uid) s),
    'devices', coalesce((select jsonb_object_agg(coalesce(dev, '?'), us) from (
        select dev, count(distinct uid) us from usage where day >= d0 group by dev) s), '{}'::jsonb));
end $$;
revoke all on function public.lgv_usage_report(text, int) from public;
grant execute on function public.lgv_usage_report(text, int) to anon, authenticated;
