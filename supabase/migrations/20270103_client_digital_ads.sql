-- Connects a client of the chat dashboard to its client in Digital Ads (digitalads.profesoronline.id): new leads and sales are reported there.
-- Safe to run twice. Run BEFORE the code that reads these columns is deployed. Needs 20270102_chat_clients.sql.

ALTER TABLE public.chat_clients ADD COLUMN IF NOT EXISTS ads_client_id TEXT;
ALTER TABLE public.chat_clients ADD COLUMN IF NOT EXISTS ads_client_name TEXT;
ALTER TABLE public.chat_clients ADD COLUMN IF NOT EXISTS ads_connected_at TIMESTAMPTZ;
-- One client in Digital Ads belongs to one client here, so two businesses can never report into the same place.
CREATE UNIQUE INDEX IF NOT EXISTS chat_clients_ads ON public.chat_clients (ads_client_id) WHERE ads_client_id IS NOT NULL;

-- What a client sold in a chat. A mistake is cancelled, not deleted.
CREATE TABLE IF NOT EXISTS public.chat_sales (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES public.chat_clients(workspace_id) ON DELETE CASCADE,
    group_id UUID NOT NULL REFERENCES public.wa_groups(id) ON DELETE CASCADE,
    ref TEXT NOT NULL,                                                 -- its name in Digital Ads: the chat itself for the first sale, its own for a repeat order
    amount BIGINT NOT NULL CHECK (amount > 0 AND amount <= 10000000000),
    product TEXT,
    sold_by TEXT,
    sold_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    cancelled_at TIMESTAMPTZ,
    cancelled_by TEXT
);
CREATE INDEX IF NOT EXISTS chat_sales_group ON public.chat_sales (group_id, sold_at);
CREATE INDEX IF NOT EXISTS chat_sales_ws ON public.chat_sales (workspace_id, sold_at);
CREATE UNIQUE INDEX IF NOT EXISTS chat_sales_ref ON public.chat_sales (ref) WHERE cancelled_at IS NULL;

-- What Digital Ads must still hear. One row per lead or repeat order; sending reads the newest state, so sending twice only updates.
CREATE TABLE IF NOT EXISTS public.chat_ads_queue (
    ref TEXT PRIMARY KEY,
    workspace_id UUID NOT NULL REFERENCES public.chat_clients(workspace_id) ON DELETE CASCADE,
    group_id UUID NOT NULL REFERENCES public.wa_groups(id) ON DELETE CASCADE,
    waiting BOOLEAN NOT NULL DEFAULT true,
    version INTEGER NOT NULL DEFAULT 1,
    tries INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    sent_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS chat_ads_queue_waiting ON public.chat_ads_queue (workspace_id, updated_at) WHERE waiting;

ALTER TABLE public.chat_sales     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_ads_queue ENABLE ROW LEVEL SECURITY;

-- Saves one sale. Returns no row when the same amount was saved in this chat a minute ago (a double click).
CREATE OR REPLACE FUNCTION public.chat_sale_add(p_ws UUID, p_group UUID, p_amount BIGINT, p_product TEXT, p_by TEXT)
RETURNS SETOF public.chat_sales LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE sid UUID := gen_random_uuid(); r TEXT := 'chat-' || p_group::text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.wa_groups g JOIN public.chat_clients c ON c.workspace_id = g.workspace_id WHERE g.id = p_group AND g.workspace_id = p_ws) THEN RAISE EXCEPTION 'not a client chat'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext(p_group::text));
  IF EXISTS (SELECT 1 FROM public.chat_sales WHERE group_id = p_group AND amount = p_amount AND cancelled_at IS NULL AND sold_at > now() - interval '1 minute') THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM public.chat_sales WHERE ref = r AND cancelled_at IS NULL) THEN r := 'sale-' || sid::text; END IF;
  RETURN QUERY INSERT INTO public.chat_sales (id, workspace_id, group_id, ref, amount, product, sold_by) VALUES (sid, p_ws, p_group, r, p_amount, p_product, p_by) RETURNING *;
END $$;

-- Puts something in the queue. p_only_new: a lead is reported once; later changes of the same chat say so themselves.
CREATE OR REPLACE FUNCTION public.chat_ads_mark(p_ws UUID, p_group UUID, p_ref TEXT, p_only_new BOOLEAN)
RETURNS VOID LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  INSERT INTO public.chat_ads_queue (ref, workspace_id, group_id) VALUES (p_ref, p_ws, p_group)
  ON CONFLICT (ref) DO UPDATE SET waiting = true, version = public.chat_ads_queue.version + 1, tries = 0, updated_at = now() WHERE NOT p_only_new
$$;

-- The key of the client in Digital Ads: encrypted in the Vault. Another client there: what was still waiting for the old one is not sent to the new one.
CREATE OR REPLACE FUNCTION public.chat_client_set_ads(p_ws UUID, p_key TEXT, p_ads_id TEXT, p_ads_name TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE sid UUID; old TEXT;
BEGIN
  SELECT ads_client_id INTO old FROM public.chat_clients WHERE workspace_id = p_ws FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'not a client'; END IF;
  IF old IS DISTINCT FROM p_ads_id THEN UPDATE public.chat_ads_queue SET waiting = false WHERE workspace_id = p_ws AND waiting; END IF;
  UPDATE public.chat_clients SET ads_client_id = p_ads_id, ads_client_name = p_ads_name, ads_connected_at = CASE WHEN old = p_ads_id THEN ads_connected_at ELSE now() END WHERE workspace_id = p_ws;
  SELECT id INTO sid FROM vault.secrets WHERE name = 'ads-client-' || p_ws::text;
  IF sid IS NULL THEN PERFORM vault.create_secret(p_key, 'ads-client-' || p_ws::text);
  ELSE PERFORM vault.update_secret(sid, p_key); END IF;
END $$;

CREATE OR REPLACE FUNCTION public.chat_client_clear_ads(p_ws UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.chat_ads_queue SET waiting = false WHERE workspace_id = p_ws AND waiting;
  UPDATE public.chat_clients SET ads_client_id = NULL, ads_client_name = NULL, ads_connected_at = NULL WHERE workspace_id = p_ws;
  DELETE FROM vault.secrets WHERE name = 'ads-client-' || p_ws::text;
END $$;

CREATE OR REPLACE FUNCTION public.chat_client_ads_key(p_ws UUID)
RETURNS TEXT LANGUAGE sql SECURITY DEFINER STABLE SET search_path = '' AS $$
  SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'ads-client-' || p_ws::text
$$;

REVOKE ALL ON FUNCTION public.chat_sale_add(UUID, UUID, BIGINT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.chat_ads_mark(UUID, UUID, TEXT, BOOLEAN) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.chat_client_set_ads(UUID, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.chat_client_clear_ads(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.chat_client_ads_key(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_sale_add(UUID, UUID, BIGINT, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.chat_ads_mark(UUID, UUID, TEXT, BOOLEAN) TO service_role;
GRANT EXECUTE ON FUNCTION public.chat_client_set_ads(UUID, TEXT, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.chat_client_clear_ads(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.chat_client_ads_key(UUID) TO service_role;
