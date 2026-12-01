-- The name Profesor Dashboard / Reline sends for a store ("One Stop - Sunter", "Multi - Tangerang") can differ from the store name saved on the client.
-- This links them: the weekly report and the client-groups API find the client and its WhatsApp group through it.
ALTER TABLE public.client_stores ADD COLUMN IF NOT EXISTS reline_name text;
