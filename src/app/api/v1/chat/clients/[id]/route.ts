import { chatRoute } from '@/lib/chat/http';
import { updateClient } from '@/lib/chat/clients';
import { CLIENT_MANAGERS } from '@/lib/chat/clients-rules';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** POST /api/v1/chat/clients/<id> { name?, mode?, phone?, status?, replyLimit? } */
export const POST = chatRoute(({ id, body }) => updateClient(id, body), { needsBody: true, roles: CLIENT_MANAGERS });
