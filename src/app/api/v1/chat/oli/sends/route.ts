import { chatRoute } from '@/lib/chat/http';
import { BOD_ROLES } from '@/lib/chat/auth';
import { oliSends } from '@/lib/chat/oli';
import { OLI_ROLES } from '@/lib/chat/oli-rules';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET /api/v1/chat/oli/sends?tab=session|client-weekly|client-monthly|team|direct&before=<time>: what Oli sent, newest first. team and direct are BOD only. */
export const GET = chatRoute(({ me, request }) => {
  const q = new URL(request.url).searchParams;
  return oliSends(me.workspaceId, (BOD_ROLES as readonly string[]).includes(me.role), { tab: q.get('tab'), before: q.get('before') });
}, { roles: OLI_ROLES });
