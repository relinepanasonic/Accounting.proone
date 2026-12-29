import { createAdminClient } from '@/lib/api/supabase-admin';
import { sendWhatsApp } from './send';
import { asDelivery, sendMedia } from './send-media';
import { adminMediaStorage } from './media-storage';
import { renderWeeklyPdf } from './weekly-pdf';
import { renderWeeklyJpeg } from './report-image';
import { weeklyFigures, weeklyFileName, type WeeklyPayload } from './weekly';
import { jakartaDate } from './report-text';
import { checkOliInput, runOliSend, type OliReport, type OliResult } from './oli-send';

/** The weekly client reports a founder can pick: the saved ones (not skipped) of the last few weeks. */
export async function loadPickableReports(workspaceId: string): Promise<Array<{ id: string; store: string; from: string; to: string; status: string }>> {
  const db = createAdminClient();
  const { data } = await db.from('wa_outbox').select('id, store_label, period_from, period_to, status, payload').eq('workspace_id', workspaceId).eq('kind', 'client-weekly').neq('status', 'skipped').order('period_from', { ascending: false }).limit(80);
  return ((data || []) as any[]).filter((r) => r.payload?.cur).map((r) => ({ id: r.id, store: r.store_label, from: r.period_from, to: r.period_to, status: r.status }));
}

/**
 * Sends from Oli's number (FONNTE_TOKEN) to one person: a message, then the chosen weekly reports as images (or as text when "send files" is off).
 * The reports are drawn from the numbers saved with the drafts. The drafts themselves are not changed: their group link and status stay as they are.
 * With previewPhone the same things go to that team number instead, marked as a preview. Every send is written to the send history.
 */
export async function sendFromOli(workspaceId: string, input: { phone: string; message: string; reportIds: string[]; previewPhone?: string | null }): Promise<OliResult | { error: string }> {
  const c = checkOliInput(input);
  if (!c.ok) return { error: c.error };
  const db = createAdminClient();

  // a preview may only go to a team number that gets reports already
  if (c.previewPhone) {
    const { data: rec } = await db.from('wa_recipients').select('phone').eq('workspace_id', workspaceId).eq('active', true);
    if (!((rec || []) as Array<{ phone: string }>).some((r) => r.phone === c.previewPhone)) return { error: 'The preview number must be one of the active report recipients (Founder page).' };
  }

  const { data: rows } = c.reportIds.length
    ? await db.from('wa_outbox').select('id, store_label, message, payload').eq('workspace_id', workspaceId).eq('kind', 'client-weekly').in('id', c.reportIds)
    : { data: [] as any[] };
  const found = ((rows || []) as any[]).filter((r) => r.payload?.cur);
  if (found.length !== c.reportIds.length) return { error: 'One of the reports is no longer there. Reload the page and pick again.' };
  const byId = new Map<string, { payload: WeeklyPayload }>(found.map((r) => [r.id as string, { payload: r.payload as WeeklyPayload }]));
  const reports: OliReport[] = found.map((r) => ({ id: r.id, store: r.store_label, caption: String(r.message || '').trim() }));

  const { data: settings } = await db.from('wa_settings').select('send_files, image_delivery').eq('workspace_id', workspaceId).maybeSingle();
  const asFile = !!settings?.send_files;
  const to = c.previewPhone || c.phone;

  const out = await runOliSend({
    sendText: async (phone, text) => { const r = await sendWhatsApp([phone], text); return { ok: r.ok, detail: r.detail }; },
    sendReport: async (phone, rep, caption) => {
      const payload = byId.get(rep.id)!.payload;
      if (!asFile) { const r = await sendWhatsApp([phone], `${caption}\n\n${weeklyFigures(payload.cur, payload.prev)}`); return { ok: r.ok, detail: `Text: ${r.detail}` }; }
      const name = weeklyFileName(payload.store, payload.from, payload.to);
      let file: { data: Uint8Array; filename: string; contentType: string } | null = null;
      try { file = { data: await renderWeeklyJpeg(payload), filename: name.replace(/\.pdf$/i, '.jpg'), contentType: 'image/jpeg' }; } catch { /* the PDF below */ }
      if (!file) {
        try { file = { data: new Uint8Array(await renderWeeklyPdf(payload)), filename: name, contentType: 'application/pdf' }; }
        catch (e: any) { return { ok: false, detail: `Could not make the report: ${e?.message || e}` }; }
      }
      const isJpg = file.contentType === 'image/jpeg';
      const r = await sendMedia({ phones: [phone], caption, ...file, path: `oli-direct/${workspaceId}/${rep.id}-${phone}.${isJpg ? 'jpg' : 'pdf'}`, delivery: asDelivery(settings?.image_delivery), storage: adminMediaStorage() });
      return { ok: r.ok, detail: `${isJpg ? 'Image' : 'PDF'} by ${r.mode}: ${r.detail}` };
    },
  }, { to, message: c.message, reports, previewFor: c.previewPhone ? c.phone : undefined });

  const summary = out.steps.map((s) => `${s.what}: ${s.ok ? 'sent' : `FAILED (${s.detail})`}`).join('; ');
  await db.from('wa_sends').insert({ workspace_id: workspaceId, kind: 'oli-direct', report_date: jakartaDate(), trigger: c.previewPhone ? 'test' : 'manual', recipients: [to], ok: out.ok, detail: summary.slice(0, 1000), text: c.message || null });
  return out;
}
