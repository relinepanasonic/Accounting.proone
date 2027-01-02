import { chatRoute } from '@/lib/chat/http';
import { addClientUser, setClientUserActive } from '@/lib/chat/clients';
import { sendLinkTo } from '@/lib/chat/client-login';
import { CLIENT_MANAGERS } from '@/lib/chat/clients-rules';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** POST /api/v1/chat/clients/<id>/users { name, email, phone } adds a person; { userId, active } takes access away or gives it back; { userId, sendLink: true } sends the sign-in link by WhatsApp. */
export const POST = chatRoute(({ id, body }) => {
  if (body?.userId === undefined) return addClientUser(id, body);
  if (!UUID.test(String(body.userId))) return Promise.resolve({ ok: false as const, status: 404, error: 'Person not found.' });
  return body.sendLink === true ? sendLinkTo(id, body.userId) : setClientUserActive(id, body.userId, body.active === true);
}, { needsBody: true, roles: CLIENT_MANAGERS });
