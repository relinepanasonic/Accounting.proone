import { answerWeb } from '@/lib/chat/web-chat';
import { cleanTurns, wantsToBuy } from '@/lib/chat/web-chat-rules';
import { allowedOrigin, chatAll, chatPerDay, chatPerMinute, ipOf, readJson, reply } from '../shared';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function OPTIONS(req: Request) { return reply(req, null, 204); }

/** A website visitor asks Fefe something. Public: guarded by origin, size and rate limits. Nothing is saved. */
export async function POST(req: Request) {
  if (!allowedOrigin(req)) return reply(req, { error: 'forbidden' }, 403);
  const body = await readJson(req);
  const turns = cleanTurns(body?.history);
  if (!turns.length || turns[turns.length - 1].from !== 'visitor') return reply(req, { error: 'empty' }, 400);
  const ip = ipOf(req);
  if (!chatPerMinute(ip) || !chatPerDay(ip) || !chatAll('all')) return reply(req, { error: 'limit' }, 429);
  try {
    const out = await answerWeb(turns, body?.lang === 'en', body?.lang === 'zh');
    // buy: the widget opens the WhatsApp number form at once, so a person can take the payment
    return out ? reply(req, { ...out, buy: wantsToBuy(turns) }) : reply(req, { error: 'off' }, 503);
  } catch (e) {
    console.error('web fefe failed', e);
    return reply(req, { error: 'unavailable' }, 502);
  }
}
