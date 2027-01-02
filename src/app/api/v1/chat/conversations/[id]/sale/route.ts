import { after } from 'next/server';
import { chatRoute } from '@/lib/chat/http';
import { addSale, cancelSale, reportSale } from '@/lib/chat/ads-link';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** POST /api/v1/chat/conversations/<id>/sale { amount, product? } or { cancelId }: a client's sale. Our own company uses the pipeline instead. */
export const POST = chatRoute(async ({ me, id, body }) => {
  if (me.role !== 'client') return { ok: false, status: 409, error: 'Use the pipeline for your own sales.' };
  const r = body?.cancelId !== undefined ? await cancelSale(me.workspaceId, id, body.cancelId, me.name) : await addSale(me.workspaceId, id, body, me.name);
  if (!r.ok) return r;
  after(() => reportSale(me.workspaceId, id, r.ref));
  return { ok: true };
}, { needsBody: true, client: true });
