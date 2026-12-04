import { saveWebLead } from '@/lib/chat/web-chat';
import { cleanLead } from '@/lib/chat/web-chat-rules';
import { allowedOrigin, ipOf, leadPerDay, readJson, reply } from '../shared';

export const dynamic = 'force-dynamic';

export async function OPTIONS(req: Request) { return reply(req, null, 204); }

/** A website visitor leaves a WhatsApp number (with consent). It lands in the sales inbox; no message is sent. */
export async function POST(req: Request) {
  if (!allowedOrigin(req)) return reply(req, { error: 'forbidden' }, 403);
  const body = await readJson(req);
  if (!body || body.company) return reply(req, { ok: true });           // "company" is a hidden field only a form-filling robot sees
  const lead = cleanLead(body);
  if (!lead.ok) return reply(req, { error: lead.error }, 400);
  if (!leadPerDay(ipOf(req))) return reply(req, { error: 'limit' }, 429);
  try {
    return (await saveWebLead(lead)) ? reply(req, { ok: true }) : reply(req, { error: 'off' }, 503);
  } catch (e) {
    console.error('web lead failed', e);
    return reply(req, { error: 'unavailable' }, 502);
  }
}
