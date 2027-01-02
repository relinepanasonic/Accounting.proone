import { NextResponse, after } from 'next/server';
import { createAdminClient } from '@/lib/api/supabase-admin';
import { parseFonnteWebhook, readWebhookPayload } from '@/lib/wa/parse-webhook';
import { deviceBySecret, ingestMessage } from '@/lib/wa/ingest';
import { afterClientMessage, afterSalesMessage } from '@/lib/chat/inbound';
import { sharedClientFor } from '@/lib/chat/clients';
import { handleSalesGroupMessage } from '@/lib/chat/group-consultant';
import { isLidDuplicate, removeLidTwin } from '@/lib/wa/lid-twin';
import { pingCodeOf } from '@/lib/chat/ping-rules';
import { recordPingSeen } from '@/lib/chat/ping';

export const dynamic = 'force-dynamic';
// The sales bot runs after the answer to Fonnte, inside this same function: it needs room for the model call (at most ~35 s) and the send.
export const maxDuration = 60;

const NO_STORE = { 'Cache-Control': 'no-store' };
const KEEP_DAYS = 7;

/** Writes one line in wa_webhook_log (what Fonnte sent and what we did). Never throws: logging must not lose a message. */
async function logCall(device: { id: string; workspace_id: string }, outcome: string, reason: string | null, contentType: string | null, payload: unknown) {
  try {
    const db = createAdminClient();
    await db.from('wa_webhook_log').insert({ workspace_id: device.workspace_id, device_id: device.id, outcome, reason, content_type: contentType, payload: payload ?? null });
    await db.from('wa_webhook_log').delete().eq('workspace_id', device.workspace_id).lt('received_at', new Date(Date.now() - KEEP_DAYS * 86400000).toISOString());
  } catch (e) {
    console.error('wa webhook log failed', e);
  }
}

/**
 * POST /api/wa/webhook/<secret>: Fonnte "incoming message" webhook for one WhatsApp device.
 * The secret in the URL identifies the device (see public.wa_devices.webhook_secret); an unknown secret gets 404.
 * Answers 200 quickly for anything it understood or chose to ignore, so Fonnte never retries or queues.
 * Answers 500 only when saving failed, so Fonnte retries a message that would otherwise be lost.
 * Every call is logged (wa_webhook_log, 7 days) with the raw payload, so a missing chat can be diagnosed.
 */
export async function POST(request: Request, ctx: { params: Promise<{ secret: string }> }) {
  const { secret } = await ctx.params;
  try {
    const device = await deviceBySecret(secret);
    if (!device) return new NextResponse(null, { status: 404, headers: NO_STORE });

    const contentType = request.headers.get('content-type');
    const payload = await readWebhookPayload(request);
    const parsed = parseFonnteWebhook(payload);
    if (!parsed) {
      await logCall(device, 'ignored', Object.keys(payload).length ? 'no text or media, or no device/sender' : 'empty body', contentType, payload);
      return NextResponse.json({ ok: true, ignored: true }, { headers: NO_STORE });
    }

    // A client's own number: private chats only, saved in the client's company and answered with the client's knowledge. Its groups are not read at all.
    if (device.is_client && parsed.isGroup) {
      await logCall(device, 'ignored', 'group message on a client number (not saved)', contentType, null);
      return NextResponse.json({ ok: true, group: true }, { headers: NO_STORE });
    }

    // Oli's connection test: noted as arrived, and nothing else (no chat, no lead, no answer).
    const ping = device.role === 'sales' && !device.is_client && !parsed.isGroup ? pingCodeOf(parsed.body) : null;
    if (ping) {
      await recordPingSeen(device.workspace_id, ping);
      await logCall(device, 'ignored', 'connection test from Oli', contentType, null);
      return NextResponse.json({ ok: true, ping: true }, { headers: NO_STORE });
    }

    // The sales number may sit in seller groups where Fefe answers questions. A group message on it is NEVER saved (not the text, not the members' numbers):
    // it is read once, and Fefe may answer it (see lib/chat/group-consultant.ts).
    if (device.role === 'sales' && parsed.isGroup) {
      after(() => handleSalesGroupMessage(device, parsed));
      await logCall(device, 'ignored', 'group message on the sales number (not saved)', contentType, null);
      return NextResponse.json({ ok: true, group: true }, { headers: NO_STORE });
    }

    // Fefe's number can be shared: a message for one of our clients goes to that client's company, and never into our own chats.
    const client = device.is_client ? device : device.role === 'sales' ? await sharedClientFor(device, parsed) : null;
    if (client) {
      if (await isLidDuplicate(client.id, parsed).catch(() => false)) return NextResponse.json({ ok: true, duplicate: true }, { headers: NO_STORE });
      const res = await ingestMessage(client, parsed, {});
      if (res.stored && res.isNew) await removeLidTwin(client.id, parsed).catch((e) => console.error('lid twin cleanup failed', e));
      await logCall(device, res.stored ? 'stored' : 'ignored', res.reason ?? 'client chat (text not kept in this log)', contentType, null);
      if (res.stored && res.isNew) after(() => afterClientMessage(client, parsed, res));
      return NextResponse.json({ ok: true, stored: res.stored }, { headers: NO_STORE });
    }

    // one message can arrive twice: with the hidden WhatsApp id (@lid) and with the real number. The hidden-id copy is not a chat of its own.
    if (await isLidDuplicate(device.id, parsed).catch(() => false)) {
      await logCall(device, 'ignored', 'the hidden-id (@lid) copy of a message that already arrived with the real number', contentType, null);
      return NextResponse.json({ ok: true, duplicate: true }, { headers: NO_STORE });
    }

    try {
      const res = await ingestMessage(device, parsed, payload);
      if (res.stored && res.isNew) await removeLidTwin(device.id, parsed).catch((e) => console.error('lid twin cleanup failed', e));
      await logCall(device, res.stored ? 'stored' : 'ignored', res.reason ?? null, contentType, payload);
      // A sales number: the bot may answer a new lead. It runs after the reply to Fonnte (see lib/chat/inbound.ts for the order of steps).
      if (res.stored && res.isNew && device.role === 'sales') after(() => afterSalesMessage(device, parsed, res));
      return NextResponse.json({ ok: true, ...res }, { headers: NO_STORE });
    } catch (err: any) {
      await logCall(device, 'error', String(err?.message || err).slice(0, 300), contentType, payload);
      throw err;
    }
  } catch (err) {
    console.error('wa webhook failed', err);
    return NextResponse.json({ ok: false, error: 'save failed' }, { status: 500, headers: NO_STORE });
  }
}

/** Fonnte (and you, in a browser) can check the URL is alive. It reveals nothing about the device. */
export async function GET(_request: Request, ctx: { params: Promise<{ secret: string }> }) {
  const { secret } = await ctx.params;
  const device = await deviceBySecret(secret).catch(() => null);
  return device ? NextResponse.json({ ok: true }, { headers: NO_STORE }) : new NextResponse(null, { status: 404, headers: NO_STORE });
}
