-- What Fefe learns from the team: suggestions made from the staff's own replies, and questions Fefe could not answer. Only APPROVED lessons reach her knowledge.
CREATE TABLE IF NOT EXISTS public.fefe_lessons (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('answer', 'gap')),
  topic TEXT,
  question TEXT NOT NULL,
  answer TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'suggested' CHECK (status IN ('suggested', 'approved', 'rejected')),
  source_key TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_by TEXT,
  decided_at TIMESTAMPTZ,
  UNIQUE (workspace_id, source_key)
);
CREATE INDEX IF NOT EXISTS fefe_lessons_status ON public.fefe_lessons (workspace_id, status, created_at DESC);
ALTER TABLE public.fefe_lessons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wa_bot_config ADD COLUMN IF NOT EXISTS lessons_at TIMESTAMPTZ;
