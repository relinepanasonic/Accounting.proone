import { chatRoute } from '@/lib/chat/http';
import * as chat from '@/lib/chat/data';
import { salesOf } from '@/lib/chat/ads-link';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET /api/v1/chat/conversations/<id>: the messages and notes of one chat, the bot state, who handles it, and the client and deals the ERP knows for that number. */
export const GET = chatRoute(async ({ me, id }) => {
  const [thread, sales] = await Promise.all([chat.loadThread(me.workspaceId, id), me.role === 'client' ? salesOf(me.workspaceId, id) : null]);
  return thread ? { ...thread, ...(sales ? { sales } : {}) } : { ok: false as const, status: 404, error: 'Chat not found.' };
}, { client: true });
