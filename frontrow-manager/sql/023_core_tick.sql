-- 023: MKC Core — a timer every 5 minutes (Supabase pg_cron), for scheduled messages.
--
-- Applied after the Message build deployed (Dec 15, 2026), on MK's go-ahead.
-- Vercel's timers here run once a day, so the database keeps time instead:
-- every 5 minutes pg_cron posts to /api/messages?op=tick, which sends the
-- scheduled messages that are due (lib/messages.js tick).
--
-- The call carries a key of purpose 'core-tick' (core.api_keys, sql/017). It
-- is made here, inside the database: the key itself sits only in Supabase's
-- vault (secret 'core_tick_key') and core.api_keys keeps its SHA-256 hash, so
-- it is never typed, shown or copied anywhere. It does not appear in the
-- Admin Console's Connections (that lists lib/api-keys.js PURPOSES only).
-- To change it: delete the vault secret and the api_keys row, run this again.
--
-- Turn the timer off: select cron.unschedule('core-tick');

create extension if not exists pg_cron;
create extension if not exists pg_net;

do $$
declare k text;
begin
  if not exists (select 1 from vault.secrets where name = 'core_tick_key') then
    k := 'mkc_' || encode(extensions.gen_random_bytes(24), 'hex');
    perform vault.create_secret(k, 'core_tick_key', 'MKC Core timer: Bearer key for /api/messages?op=tick (sql/023)');
    update core.api_keys set revoked_at = now() where purpose = 'core-tick' and revoked_at is null;
    insert into core.api_keys (purpose, label, key_hash, key_hint)
      values ('core-tick', 'Timer (Supabase pg_cron, sql/023)', encode(extensions.digest(k, 'sha256'), 'hex'), right(k, 4));
  end if;
end $$;

select cron.schedule(
  'core-tick',
  '*/5 * * * *',
  $job$
  select net.http_post(
    url := 'https://core.mkcworkspace.com/api/messages?op=tick',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'core_tick_key')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 25000
  );
  $job$
);
