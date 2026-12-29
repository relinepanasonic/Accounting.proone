import { normalizeIdPhone } from './stats';

/**
 * "Send from Oli to a person": a founder types a WhatsApp number and a message, and may tick weekly client reports to go with it. A preview goes first to a
 * team number (the founder's own), so the text and the reports are seen before the real person gets them. Pure parts here, with the sending passed in, so the
 * rules are tested.
 */
export const MAX_MESSAGE = 1500;
export const MAX_REPORTS = 10;

export interface OliReport { id: string; store: string; caption: string }
export interface StepResult { ok: boolean; detail: string }
export interface OliDeps {
  sendText(phone: string, text: string): Promise<StepResult>;
  sendReport(phone: string, report: OliReport, caption: string): Promise<StepResult>;
}
export interface OliStep { what: string; ok: boolean; detail: string }
export interface OliResult { ok: boolean; steps: OliStep[] }

/** An Indonesian number (0812..., 62812..., +62 812-...) as 62812..., or null when it is not one. */
export function cleanPhone(raw: string | null | undefined): string | null {
  const p = normalizeIdPhone(String(raw ?? ''));
  return /^62\d{8,13}$/.test(p) ? p : null;
}

/** What the preview adds on top, so nobody mistakes it for the real message. */
export const previewMark = (to: string) => `[PREVIEW, belum dikirim ke ${to}. Kirim yang asli setelah OK.]`;

/** Checks what the form sent. Returns the cleaned input or the problem in words. */
export function checkOliInput(i: { phone: string; message: string; reportIds: string[]; previewPhone?: string | null }):
  { ok: true; phone: string; message: string; reportIds: string[]; previewPhone: string | null } | { ok: false; error: string } {
  const phone = cleanPhone(i.phone);
  if (!phone) return { ok: false, error: 'Use an Indonesian number, like 0812... or 62812...' };
  const message = String(i.message ?? '').replace(/\r\n/g, '\n').trim();
  if (message.length > MAX_MESSAGE) return { ok: false, error: `The message is too long (at most ${MAX_MESSAGE} characters).` };
  const reportIds = [...new Set((i.reportIds || []).map(String))];
  if (reportIds.length > MAX_REPORTS) return { ok: false, error: `At most ${MAX_REPORTS} reports in one send.` };
  if (!message && !reportIds.length) return { ok: false, error: 'Write a message or tick at least one report.' };
  let previewPhone: string | null = null;
  if (i.previewPhone) {
    previewPhone = cleanPhone(i.previewPhone);
    if (!previewPhone) return { ok: false, error: 'The preview number is not valid.' };
  }
  return { ok: true, phone, message, reportIds, previewPhone };
}

/**
 * The message first, then each report. The message failing stops everything (a wrong number says nothing about the reports); a report failing does not stop
 * the others. With `preview` the same things go to the preview number instead, marked as a preview.
 */
export async function runOliSend(deps: OliDeps, i: { to: string; message: string; reports: OliReport[]; previewFor?: string }): Promise<OliResult> {
  const steps: OliStep[] = [];
  const preview = !!i.previewFor;
  const mark = preview ? `${previewMark(i.previewFor!)}\n\n` : '';
  let stop = false;
  if (i.message) {
    const r = await deps.sendText(i.to, `${mark}${i.message}`).catch((e: any) => ({ ok: false, detail: String(e?.message || e) }));
    steps.push({ what: 'Message', ok: r.ok, detail: r.detail });
    if (!r.ok) stop = true;
  }
  if (!stop) {
    for (const rep of i.reports) {
      const r = await deps.sendReport(i.to, rep, preview ? `[PREVIEW] ${rep.caption}` : rep.caption).catch((e: any) => ({ ok: false, detail: String(e?.message || e) }));
      steps.push({ what: rep.store, ok: r.ok, detail: r.detail });
    }
  }
  return { ok: steps.length > 0 && steps.every((s) => s.ok), steps };
}
