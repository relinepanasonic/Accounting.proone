-- The ping test (Oli sends Fefe a test message). ping_state is written by the clock, ping_seen by the webhook.
ALTER TABLE public.wa_bot_config ADD COLUMN IF NOT EXISTS ping_state JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.wa_bot_config ADD COLUMN IF NOT EXISTS ping_seen JSONB;

-- the clock also wakes every 5 minutes for the health watch and the ping test
SELECT cron.unschedule('flow-tick') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'flow-tick');
SELECT cron.schedule('flow-tick', '* * * * *', $job$
  SELECT net.http_post(
    url := 'https://erp.profesoronline.id/api/v1/chat/flows/tick',
    headers := jsonb_build_object('content-type', 'application/json', 'x-flow-tick', (SELECT key FROM public.flow_tick_key WHERE id = 1)),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000
  )
  WHERE EXISTS (SELECT 1 FROM public.bot_flow_sessions WHERE kind = 'wait' AND resume_at <= now())
     OR EXISTS (SELECT 1 FROM public.chat_broadcasts WHERE status = 'running' AND next_send_at <= now())
     OR EXISTS (SELECT 1 FROM public.chat_meetings WHERE status = 'booked' AND confirm_sent_at IS NULL AND starts_at > now() AND starts_at <= now() + interval '60 minutes')
     OR EXISTS (SELECT 1 FROM public.chat_meetings WHERE status = 'booked' AND reminded_at IS NULL AND starts_at > now() AND starts_at <= now() + interval '15 minutes')
     OR (extract(minute FROM now())::int % 10 = 0 AND EXISTS (SELECT 1 FROM public.wa_bot_config WHERE nudge_enabled))
     OR (extract(minute FROM now())::int % 5 = 0 AND EXISTS (SELECT 1 FROM public.wa_bot_config));
$job$);
