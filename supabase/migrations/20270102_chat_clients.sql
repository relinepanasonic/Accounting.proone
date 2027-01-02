-- Chat dashboard for our clients. Each client is a company of its own (workspaces.is_client), so chats, knowledge, prices and settings are separate by
-- workspace_id. Client people are NEVER in workspace_members: they can open the chat dashboard and nothing in the ERP.
-- The is_client flags keep client companies and client numbers out of our own reports, timers and company lists.
-- Safe to run twice. Run BEFORE the code that reads these columns is deployed.

ALTER TABLE public.workspaces    ADD COLUMN IF NOT EXISTS is_client BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public.wa_devices    ADD COLUMN IF NOT EXISTS is_client BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public.wa_bot_config ADD COLUMN IF NOT EXISTS is_client BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS public.chat_clients (
    workspace_id UUID PRIMARY KEY REFERENCES public.workspaces(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    code TEXT NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9]{4,12}$'),      -- in the wa.me link of a client that shares Fefe's number
    number_mode TEXT NOT NULL DEFAULT 'shared' CHECK (number_mode IN ('shared', 'own')),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused')),
    reply_limit INTEGER NOT NULL DEFAULT 1000 CHECK (reply_limit BETWEEN 0 AND 100000),   -- AI replies a month
    token_set_at TIMESTAMPTZ,                                          -- when the client's own Fonnte key was saved (the key itself is in the Vault)
    created_by TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Who may sign in for a client. The account is made by us when the person is added, so nobody can claim a seat by registering with the same email.
CREATE TABLE IF NOT EXISTS public.chat_client_users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES public.chat_clients(workspace_id) ON DELETE CASCADE,
    user_id UUID NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE CHECK (email = lower(email)),
    phone TEXT NOT NULL UNIQUE,                                        -- 62812...: the sign-in link goes here
    active BOOLEAN NOT NULL DEFAULT true,
    last_link_at TIMESTAMPTZ,
    links_day DATE,
    links_count INTEGER NOT NULL DEFAULT 0,
    last_seen_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS chat_client_users_ws ON public.chat_client_users (workspace_id);

-- Which client a person on Fefe's shared number is talking to (set by the code in their first message).
CREATE TABLE IF NOT EXISTS public.chat_shared_routes (
    wa_id TEXT PRIMARY KEY,
    workspace_id UUID NOT NULL REFERENCES public.chat_clients(workspace_id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.chat_products (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    price BIGINT CHECK (price IS NULL OR price >= 0),                  -- Rupiah; empty = Fefe says the team will check
    unit TEXT,
    note TEXT,
    active BOOLEAN NOT NULL DEFAULT true,
    updated_by TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS chat_products_name ON public.chat_products (workspace_id, lower(name));

-- Server only: row level security on, and no policy, so a signed-in browser reads nothing here.
ALTER TABLE public.chat_clients       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_client_users  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_shared_routes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_products      ENABLE ROW LEVEL SECURITY;

-- One step: the company, its settings (Fefe starts OFF), its client row and its number.
CREATE OR REPLACE FUNCTION public.chat_client_create(p_name TEXT, p_code TEXT, p_mode TEXT, p_phone TEXT, p_by TEXT)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE ws UUID;
BEGIN
  INSERT INTO public.workspaces (name, slug, currency, is_client) VALUES (p_name, 'client-' || lower(p_code), 'IDR', true) RETURNING id INTO ws;
  INSERT INTO public.wa_bot_config (workspace_id, company_name, enabled, is_client) VALUES (ws, p_name, false, true);
  INSERT INTO public.chat_clients (workspace_id, name, code, number_mode, created_by) VALUES (ws, p_name, p_code, p_mode, p_by);
  INSERT INTO public.wa_devices (workspace_id, phone, label, role, active, is_client) VALUES (ws, p_phone, 'Sales', 'sales', true, true);
  RETURN ws;
END $$;

-- The client's own Fonnte key: encrypted in the Vault, written here, read only by the server.
CREATE OR REPLACE FUNCTION public.chat_client_set_token(p_ws UUID, p_token TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE sid UUID;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.chat_clients WHERE workspace_id = p_ws) THEN RAISE EXCEPTION 'not a client'; END IF;
  SELECT id INTO sid FROM vault.secrets WHERE name = 'fonnte-client-' || p_ws::text;
  IF sid IS NULL THEN PERFORM vault.create_secret(p_token, 'fonnte-client-' || p_ws::text);
  ELSE PERFORM vault.update_secret(sid, p_token); END IF;
  UPDATE public.chat_clients SET token_set_at = now() WHERE workspace_id = p_ws;
END $$;

CREATE OR REPLACE FUNCTION public.chat_client_token(p_ws UUID)
RETURNS TEXT LANGUAGE sql SECURITY DEFINER STABLE SET search_path = '' AS $$
  SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'fonnte-client-' || p_ws::text
$$;

REVOKE ALL ON FUNCTION public.chat_client_create(TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.chat_client_set_token(UUID, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.chat_client_token(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_client_create(TEXT, TEXT, TEXT, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.chat_client_set_token(UUID, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.chat_client_token(UUID) TO service_role;
