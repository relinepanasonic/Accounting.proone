import { chatRoute } from '@/lib/chat/http';
import { oliWeek } from '@/lib/chat/oli';
import { OLI_ROLES } from '@/lib/chat/oli-rules';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET /api/v1/chat/oli/week?store=&from=YYYY-MM-DD: the session reports of each day of one store's week. */
export const GET = chatRoute(({ me, request }) => {
  const q = new URL(request.url).searchParams;
  return oliWeek(me.workspaceId, q.get('store'), q.get('from'));
}, { roles: OLI_ROLES });
