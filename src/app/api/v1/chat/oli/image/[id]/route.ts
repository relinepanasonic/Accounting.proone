import { NextResponse } from 'next/server';
import { chatRoute } from '@/lib/chat/http';
import { oliImage } from '@/lib/chat/oli';
import { OLI_ROLES } from '@/lib/chat/oli-rules';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** GET /api/v1/chat/oli/image/<id>?type=weekly|session: the report as the client got it (an image, or a PDF for some session reports). */
export const GET = chatRoute(async ({ me, id, request }) => {
  const f = await oliImage(me.workspaceId, id, new URL(request.url).searchParams.get('type'));
  if (!f) return { ok: false, status: 404, error: 'There is no saved copy of this report.' };
  return new NextResponse(Buffer.from(f.bytes), { headers: { 'Content-Type': f.mime, 'Cache-Control': 'private, max-age=300' } });
}, { roles: OLI_ROLES });
