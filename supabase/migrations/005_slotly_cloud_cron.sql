-- Slotly cloud app: wake the scheduler every minute.
--
-- Vercel functions can't keep a timer running, so pg_cron calls the app's
-- /api/cron/tick endpoint once a minute (via pg_net). That sends workflow steps
-- that are due (reminders, follow-ups) and retries Supabase uploads.
-- The endpoint needs the app's CRON_SECRET, kept in Vault as `slotly_cron_secret`
-- (added separately, never in this file). The URL is kept in Vault as `slotly_app_url`.

create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.unschedule(jobid) from cron.job where jobname = 'slotly-scheduler-tick';
select cron.schedule(
  'slotly-scheduler-tick',
  '* * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'slotly_app_url') || '/api/cron/tick',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'slotly_cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000
  );
  $$
);
