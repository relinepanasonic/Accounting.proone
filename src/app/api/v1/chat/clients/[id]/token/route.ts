import { chatRoute } from '@/lib/chat/http';
import { saveClientToken } from '@/lib/chat/clients';
import { CLIENT_MANAGERS } from '@/lib/chat/clients-rules';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** POST /api/v1/chat/clients/<id>/token { token }: the Fonnte key of the client's own number. Stored encrypted, never returned. */
export const POST = chatRoute(({ id, body }) => saveClientToken(id, body?.token), { needsBody: true, roles: CLIENT_MANAGERS });
