import { chatRoute } from '@/lib/chat/http';
import { BOD_ROLES } from '@/lib/chat/auth';
import { CLIENT_MANAGERS } from '@/lib/chat/clients-rules';
import { OLI_ROLES } from '@/lib/chat/oli-rules';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET /api/v1/chat/me: who is signed in to the chat dashboard, and whether they are the BOD (founder or superadmin) and may open Oli's pages. */
export const GET = chatRoute(async ({ me }) => ({ id: me.userId, name: me.name, role: me.role, isBod: (BOD_ROLES as readonly string[]).includes(me.role), canOli: (OLI_ROLES as readonly string[]).includes(me.role), canClients: (CLIENT_MANAGERS as readonly string[]).includes(me.role), staff: !!me.staff, client: me.client ?? null }), { client: true });
