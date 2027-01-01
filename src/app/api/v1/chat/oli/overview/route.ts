import { chatRoute } from '@/lib/chat/http';
import { BOD_ROLES } from '@/lib/chat/auth';
import { oliOverview } from '@/lib/chat/oli';
import { OLI_ROLES } from '@/lib/chat/oli-rules';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET /api/v1/chat/oli/overview: Oli's number, this week's client reports, session reports per day, and (BOD only) the team reports. */
export const GET = chatRoute(({ me }) => oliOverview(me.workspaceId, (BOD_ROLES as readonly string[]).includes(me.role)), { roles: OLI_ROLES });
