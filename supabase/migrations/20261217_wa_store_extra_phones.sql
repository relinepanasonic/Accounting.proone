-- WA Control: extra people who get a store's weekly client report too (for example the client's PIC on a personal number).
-- When an admin presses Send on a weekly draft, Oli sends it to the client's group as before, and then to each active number here for that store.
-- Safe to run twice.

CREATE TABLE IF NOT EXISTS public.wa_store_extra_phones (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
    store_label TEXT NOT NULL,                    -- "Reline - Multi - Tangerang", as the performance feed names it
    phone TEXT NOT NULL,                          -- 62812...
    name TEXT,
    active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (workspace_id, store_label, phone)
);

ALTER TABLE public.wa_store_extra_phones ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS wa_finance_read ON public.wa_store_extra_phones;
CREATE POLICY wa_finance_read ON public.wa_store_extra_phones FOR SELECT USING (public.is_finance_member(workspace_id));

-- Osmar Chandra, PIC of Panasonic, gets the weekly report of the three Panasonic stores in Great Jakarta 1.
INSERT INTO public.wa_store_extra_phones (workspace_id, store_label, phone, name)
SELECT DISTINCT workspace_id, store_label, '6281113205175', 'Osmar'
FROM public.wa_outbox
WHERE kind = 'client-weekly' AND store_label IN ('Reline - Sumber Multi - Cinere', 'Reline - One Stop - Sunter', 'Reline - Multi - Tangerang')
ON CONFLICT (workspace_id, store_label, phone) DO NOTHING;
