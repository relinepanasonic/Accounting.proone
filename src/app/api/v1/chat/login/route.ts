import { NextResponse, after } from 'next/server';
import { requestLink } from '@/lib/chat/client-login';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * POST /api/v1/chat/login { who }: the sign-in form of the chat dashboard (no login needed). When the email or WhatsApp number is on the client list, a link goes to the
 * number on the list. The answer is always the same and comes before the lookup, so neither the text nor the time tells who is a client.
 */
export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const who = typeof body?.who === 'string' ? body.who.slice(0, 120) : '';
  after(async () => { try { const r = await requestLink(who); if (r !== 'sent') console.warn('client login:', r); } catch (e) { console.error('client login failed', e); } });
  return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
}
