import { chatRoute } from '@/lib/chat/http';
import { oliReports } from '@/lib/chat/oli';
import { OLI_ROLES } from '@/lib/chat/oli-rules';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET /api/v1/chat/oli/reports?month=YYYY-MM: one row per store, a cell per week and one for the monthly report. */
export const GET = chatRoute(({ me, request }) => oliReports(me.workspaceId, new URL(request.url).searchParams.get('month')), { roles: OLI_ROLES });
