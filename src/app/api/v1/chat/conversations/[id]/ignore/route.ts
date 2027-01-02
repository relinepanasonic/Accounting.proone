import { after } from 'next/server';
import { chatRoute } from '@/lib/chat/http';
import * as chat from '@/lib/chat/data';
import { reportIgnored } from '@/lib/chat/ads-link';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** POST /api/v1/chat/conversations/<id>/ignore { ignored: true | false }: mark the chat "not a lead" (the bot stays quiet, no lead, out of the numbers), or give it back. */
export const POST = chatRoute(async ({ me, id, body }) => {
  const r = await chat.setChatIgnored(me.workspaceId, id, body?.ignored !== false, `Marked "not a lead" by ${me.name}.`);
  if (r.ok && me.role === 'client') after(() => reportIgnored(me.workspaceId, id));
  return r;
}, { needsBody: true, client: true });
