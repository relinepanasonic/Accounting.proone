import { NextResponse } from 'next/server';
import { authorizeErpApi } from '@/lib/api/erp-report';
import { createAdminClient } from '@/lib/api/supabase-admin';
import { resolveAppStore } from '@/lib/wa/store-lookup';
import { asDelivery, sendMedia } from '@/lib/wa/send-media';
import { adminMediaStorage } from '@/lib/wa/media-storage';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

const NO_STORE = { 'Cache-Control': 'no-store' };
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: NO_STORE });
const MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
const MAX_PDF = 15 * 1024 * 1024;

function parse(source: unknown, store: unknown, workspace: unknown, month: unknown) {
  const src: 'dashboard' | 'reline' | null = source === 'dashboard' || source === 'reline' ? source : null;
  const st = String(store ?? '').trim();
  const ws = String(workspace ?? '').trim();
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(String(month ?? '').trim());
  if (!src) return { error: 'source must be "dashboard" or "reline".' };
  if (!st || st.length > 200) return { error: 'store is required.' };
  if (ws.length > 100) return { error: 'workspace is too long.' };
  if (!m) return { error: 'month must be YYYY-MM.' };
  const year = Number(m[1]); const mon = Number(m[2]);
  const last = new Date(Date.UTC(year, mon, 0)).getUTCDate();
  return { value: { source: src, store: st, workspace: ws, month: `${m[1]}-${m[2]}`, from: `${m[1]}-${m[2]}-01`, to: `${m[1]}-${m[2]}-${String(last).padStart(2, '0')}`, title: `${MONTHS[mon - 1]} ${year}` } };
}

async function activeWorkspace(db: ReturnType<typeof createAdminClient>) {
  const { data: dev } = await db.from('wa_devices').select('workspace_id').eq('active', true).eq('is_client', false).limit(1).maybeSingle();
  return dev?.workspace_id as string | undefined;
}

/**
 * GET /api/v1/erp/wa/client-monthly?source=&store=&workspace=&month=YYYY-MM: where the monthly report of that store stands.
 *   { group: <name or null>, status: "not_sent" | "sent" | "failed", sentAt, canSend }  (names only)
 * POST (multipart/form-data) the same fields + file (the monthly report PDF the app made) + optional resend=1, sentBy:
 *   Oli sends the PDF to the client's WhatsApp group. 409 no_group / already_sent / pdf_off, 413 too big, 400 not a PDF.
 * Header: Authorization: Bearer <ERP_API_KEY>.
 */
export async function GET(request: Request) {
  if (!authorizeErpApi(request)) return new NextResponse(null, { status: 401, headers: NO_STORE });
  const u = new URL(request.url).searchParams;
  const p = parse(u.get('source'), u.get('store'), u.get('workspace'), u.get('month'));
  if ('error' in p) return reply({ error: 'bad_request', message: p.error }, 400);
  const q = p.value;
  try {
    const db = createAdminClient();
    const ws = await activeWorkspace(db);
    if (!ws) return reply({ error: 'no_device', message: 'No WhatsApp device is connected in the ERP.' }, 503);
    const found = await resolveAppStore(ws, q);
    const { data: row } = await db.from('wa_outbox').select('status, sent_at').eq('workspace_id', ws).eq('kind', 'client-monthly').eq('store_label', found.label).eq('period_from', q.from).maybeSingle();
    const status = row?.status === 'sent' ? 'sent' : row?.status === 'failed' ? 'failed' : 'not_sent';
    return reply({ ok: true, store: q.store, month: q.month, client: found.clientName || null, group: found.groupName || (found.groupId ? 'Unnamed group' : null), status, sentAt: row?.sent_at || null, canSend: Boolean(found.groupId) });
  } catch (e: any) {
    console.error('client-monthly status failed', e);
    return reply({ error: 'server_error', message: e?.message || 'Could not read the status.' }, 500);
  }
}

export async function POST(request: Request) {
  if (!authorizeErpApi(request)) return new NextResponse(null, { status: 401, headers: NO_STORE });
  let fd: FormData;
  try { fd = await request.formData(); } catch { return reply({ error: 'bad_request', message: 'The body must be multipart/form-data.' }, 400); }
  const p = parse(fd.get('source'), fd.get('store'), fd.get('workspace'), fd.get('month'));
  if ('error' in p) return reply({ error: 'bad_request', message: p.error }, 400);
  const q = p.value;
  const resend = String(fd.get('resend') || '') === '1';
  const sentBy = String(fd.get('sentBy') || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  const file = fd.get('file');
  if (!(file instanceof File) || file.size === 0) return reply({ error: 'bad_request', message: 'file (the PDF) is required.' }, 400);
  if (file.size > MAX_PDF) return reply({ error: 'too_big', message: 'The PDF is over 15 MB.' }, 413);
  const data = new Uint8Array(await file.arrayBuffer());
  if (String.fromCharCode(...data.slice(0, 5)) !== '%PDF-') return reply({ error: 'bad_request', message: 'The file is not a PDF.' }, 400);

  try {
    const db = createAdminClient();
    const ws = await activeWorkspace(db);
    if (!ws) return reply({ error: 'no_device', message: 'No WhatsApp device is connected in the ERP.' }, 503);
    const found = await resolveAppStore(ws, q);
    const info = { store: q.store, month: q.month, client: found.clientName || null, group: found.groupName || null };
    if (!found.groupId || !found.groupName) return reply({ error: 'no_group', message: 'This client has no WhatsApp group linked yet. Link it in the ERP (Optimizing > Clients).', ...info }, 409);

    const { data: group } = await db.from('wa_groups').select('wa_id, is_group').eq('id', found.groupId).eq('workspace_id', ws).maybeSingle();
    if (!group) return reply({ error: 'no_group', message: 'The linked group no longer exists.', ...info }, 409);
    const { data: settings } = await db.from('wa_settings').select('send_files, image_delivery').eq('workspace_id', ws).maybeSingle();
    if (!settings?.send_files) return reply({ error: 'pdf_off', message: 'Sending PDF files is switched off (WA Control > Founder).', ...info }, 409);

    const { data: existing } = await db.from('wa_outbox').select('id, status, sent_at').eq('workspace_id', ws).eq('kind', 'client-monthly').eq('store_label', found.label).eq('period_from', q.from).maybeSingle();
    if (existing?.status === 'sent' && !resend) return reply({ error: 'already_sent', message: 'This monthly report was already sent to the group.', sentAt: existing.sent_at, ...info }, 409);
    if (existing?.status === 'sending') return reply({ error: 'busy', message: 'This report is being sent right now.', ...info }, 409);

    const caption = `Laporan bulanan ${q.title}\n${q.store}`;
    const base = { workspace_id: ws, kind: 'client-monthly', store_label: found.label, client_name: found.clientName || null, group_id: found.groupId, period_from: q.from, period_to: q.to, message: caption };
    let id = existing?.id as string | undefined;
    if (id) await db.from('wa_outbox').update({ ...base, status: 'sending', detail: null }).eq('id', id);
    else { const ins = await db.from('wa_outbox').insert({ ...base, status: 'sending' }).select('id').single(); id = ins.data?.id; if (!id) return reply({ error: 'server_error', message: ins.error?.message || 'Could not start the send.' }, 500); }

    const target = group.is_group ? `${group.wa_id}@g.us` : group.wa_id;
    const safe = q.store.replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 60);
    const r = await sendMedia({ phones: [target], caption, data, filename: `Laporan-Bulanan-${safe}-${q.month}.pdf`, contentType: 'application/pdf', path: `monthly/${ws}/${q.month}/${id}.pdf`, delivery: asDelivery(settings?.image_delivery), storage: adminMediaStorage() });
    const detail = `PDF by ${r.mode}: ${r.detail}${sentBy ? ` (sent from the app by ${sentBy})` : ''}`;
    await db.from('wa_outbox').update(r.ok ? { status: 'sent', detail, sent_at: new Date().toISOString() } : { status: existing?.status === 'sent' ? 'sent' : 'failed', detail }).eq('id', id);
    return r.ok ? reply({ ok: true, sent: true, detail, ...info }) : reply({ error: 'send_failed', message: r.detail, ...info }, 502);
  } catch (e: any) {
    console.error('client-monthly send failed', e);
    return reply({ error: 'server_error', message: e?.message || 'Could not send the report.' }, 500);
  }
}
