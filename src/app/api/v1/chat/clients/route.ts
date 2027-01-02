import { chatRoute } from '@/lib/chat/http';
import { createClientCompany, listClients } from '@/lib/chat/clients';
import { CLIENT_MANAGERS } from '@/lib/chat/clients-rules';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET /api/v1/chat/clients: the client list with their number, usage and people. BOD and admins only. */
export const GET = chatRoute(async () => ({ clients: await listClients() }), { roles: CLIENT_MANAGERS });
/** POST /api/v1/chat/clients { name, mode: "shared" | "own", phone? }: a new client, with its own chats, knowledge and prices. Fefe starts switched off. */
export const POST = chatRoute(({ me, body }) => createClientCompany(body, me.name), { needsBody: true, roles: CLIENT_MANAGERS });
