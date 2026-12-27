-- Runs the tick function every 30 seconds. Replace <PROJECT_URL> with the Supabase project URL.
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;
select cron.schedule('pow-tick', '30 seconds', $$
  select net.http_post(url := '<PROJECT_URL>/functions/v1/pow-tick',
    headers := jsonb_build_object('content-type', 'application/json', 'x-cron', (select val from pow.config where key = 'cron_secret')),
    body := '{}'::jsonb, timeout_milliseconds := 25000) $$);
