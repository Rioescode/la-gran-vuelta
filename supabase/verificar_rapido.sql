-- La Gran Vuelta · ⚡ verificación rápida.
-- Antes: un reloj (pg_cron) revisaba los comentarios de Instagram 1 vez por minuto → hasta 60 s de espera.
-- Ahora: mientras alguien está en la pantalla del código, su navegador pide "¡revisa ya!" y el servidor
-- revisa Instagram cada 10 segundos (para todos a la vez, así no gastamos de más). El reloj de cada minuto sigue
-- como respaldo. El secreto del reloj nunca sale de la base de datos.
-- Se pega una vez en Supabase → SQL Editor → Run. Se puede volver a correr sin romper nada.

alter table public.claims add column if not exists checks     int not null default 0;   -- cuántas veces revisamos
alter table public.claims add column if not exists last_check timestamptz;              -- la última revisión

-- pedir una revisión ahora (máximo 1 cada 10 s para todo el juego) y ver cómo va
create or replace function public.claim_nudge(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  c claims; last timestamptz;
begin
  select * into c from claims where id = p_id;
  if c.id is null or c.status = 'expired' or (c.status = 'pending' and c.created_at < now() - interval '2 hours') then
    return jsonb_build_object('status', 'expired');
  end if;
  if c.status <> 'pending' then return jsonb_build_object('status', c.status); end if;
  perform pg_advisory_xact_lock(hashtext('lgv_nudge'));
  last := (select value::timestamptz from private.config where key = 'last_nudge');
  if last is null or last < now() - interval '10 seconds' then
    last := now();
    insert into private.config (key, value) values ('last_nudge', last::text)
      on conflict (key) do update set value = excluded.value;
    perform net.http_post(
      url     := 'https://ayrdeqoxgblezlfhjnlf.supabase.co/functions/v1/verify-codes',
      headers := jsonb_build_object('Content-Type', 'application/json',
                                    'x-cron-secret', (select value from private.config where key = 'cron_secret')),
      body    := '{}'::jsonb);
    update claims set checks = checks + 1, last_check = last
      where status = 'pending' and created_at > now() - interval '2 hours';
    select * into c from claims where id = p_id;
  end if;
  return jsonb_build_object('status', 'pending', 'checks', c.checks,
    'last_check', extract(epoch from c.last_check), 'now', extract(epoch from now()));
end $$;
revoke all on function public.claim_nudge(uuid) from public;
grant execute on function public.claim_nudge(uuid) to anon, authenticated;

-- el reloj de cada minuto también cuenta sus revisiones
select cron.unschedule('lgv-verify') where exists (select 1 from cron.job where jobname = 'lgv-verify');
select cron.schedule('lgv-verify', '* * * * *', $cron$
  update public.claims set checks = checks + 1, last_check = now()
    where status = 'pending' and created_at > now() - interval '2 hours';
  select net.http_post(
    url     := 'https://ayrdeqoxgblezlfhjnlf.supabase.co/functions/v1/verify-codes',
    headers := jsonb_build_object('Content-Type', 'application/json',
                                  'x-cron-secret', (select value from private.config where key = 'cron_secret')),
    body    := '{}'::jsonb)
  where exists (select 1 from public.claims where status = 'pending' and created_at > now() - interval '2 hours');
$cron$);
