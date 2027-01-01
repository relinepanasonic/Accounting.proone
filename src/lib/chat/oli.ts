import { createAdminClient } from '@/lib/api/supabase-admin';
import { loadBoard, loadWeekDetail } from '@/lib/wa/board-data';
import { shiftMonth, validMonth } from '@/lib/wa/board';
import { jakartaDate } from '@/lib/wa/report-text';
import { renderWeeklyJpeg } from '@/lib/wa/report-image';
import type { WeeklyPayload } from '@/lib/wa/weekly';
import { loadHealth } from './health';
import { lastDays, mayOpenTab, recipientNames, sendTab, titleOf, validCursor, validDay, weekSummary, type WeekRow } from './oli-rules';

/** Oli's pages in the chat dashboard. Read only: approving and sending stays in the ERP (WA Control). Every query is limited to one company. */

const PAGE = 50;
const bad = (status: number, error: string) => ({ ok: false as const, status, error });

export async function oliOverview(ws: string, isBod: boolean) {
  const db = createAdminClient();
  const today = jakartaDate();
  const days = lastDays(today, 7);
  const count = (date: string, ok: boolean) =>
    db.from('wa_sends').select('id', { count: 'exact', head: true }).eq('workspace_id', ws).eq('kind', 'session').eq('ok', ok).eq('report_date', date);
  const lastOf = (kind: string) =>
    db.from('wa_sends').select('kind, report_date, ok, created_at').eq('workspace_id', ws).eq('kind', kind).order('created_at', { ascending: false }).limit(1).maybeSingle();

  const [health, latest, settings, extras, perDay, team] = await Promise.all([
    loadHealth(ws),
    db.from('wa_outbox').select('period_from, period_to').eq('workspace_id', ws).eq('kind', 'client-weekly').order('period_from', { ascending: false }).limit(1).maybeSingle(),
    db.from('wa_settings').select('auto_send, send_files').eq('workspace_id', ws).maybeSingle(),
    db.from('wa_store_extra_phones').select('store_label, name').eq('workspace_id', ws).eq('active', true).order('store_label'),
    Promise.all(days.map(async (date) => { const [s, f] = await Promise.all([count(date, true), count(date, false)]); return { date, sent: s.count ?? 0, failed: f.count ?? 0 }; })),
    isBod ? Promise.all(['daily', 'weekly', 'monthly'].map(lastOf)) : Promise.resolve([]),
  ]);

  let week = null;
  if (latest.data) {
    const { data, error } = await db.from('wa_outbox').select('id, store_label, client_name, group_id, status, detail').eq('workspace_id', ws).eq('kind', 'client-weekly').eq('period_from', latest.data.period_from);
    if (error) throw error;
    week = { from: latest.data.period_from as string, to: latest.data.period_to as string, ...weekSummary((data || []) as WeekRow[]) };
  }
  const device = health.devices.find((d) => d.role === 'admin');
  return {
    number: device ? { ok: device.ok, status: device.deviceStatus, text: device.text } : null,
    week, days: perDay,
    sendFiles: !!settings.data?.send_files,
    extras: ((extras.data || []) as Array<{ store_label: string; name: string | null }>).map((e) => ({ store: e.store_label, name: e.name || 'No name' })),
    team: isBod ? { autoSend: !!settings.data?.auto_send, last: team.map((t) => t.data).filter(Boolean).map((t: any) => ({ kind: t.kind, date: t.report_date, ok: t.ok, at: t.created_at })) } : null,
  };
}

export async function oliReports(ws: string, month: string | null) {
  const thisMonth = jakartaDate().slice(0, 7);
  const board = await loadBoard(ws, validMonth(month, thisMonth));
  // the first days of a month have no weekly report yet: open on last month instead of an empty table (only when no month was asked for)
  if (!month && board.rows.length === 0) return { ...(await loadBoard(ws, shiftMonth(thisMonth, -1))), thisMonth };
  return { ...board, thisMonth };
}

export async function oliWeek(ws: string, store: string | null, from: string | null) {
  const day = validDay(from);
  if (!store || store.length > 200 || !day) return bad(400, 'Pick a store and a week.');
  return { detail: await loadWeekDetail(ws, store, day) };
}

export async function oliSends(ws: string, isBod: boolean, q: { tab: string | null; before: string | null }) {
  const tab = sendTab(q.tab);
  if (!mayOpenTab(tab, isBod)) return bad(403, 'Only the BOD can see these reports.');
  const db = createAdminClient();
  const before = validCursor(q.before);

  if (tab === 'client-weekly' || tab === 'client-monthly') {
    let sel = db.from('wa_outbox').select('id, store_label, client_name, period_from, period_to, status, detail, sent_at, wa_groups(name)')
      .eq('workspace_id', ws).eq('kind', tab).not('sent_at', 'is', null).order('sent_at', { ascending: false }).limit(PAGE + 1);
    if (before) sel = sel.lt('sent_at', before);
    const { data, error } = await sel;
    if (error) throw error;
    const rows = (data || []) as any[];
    return {
      tab, more: rows.length > PAGE,
      sends: rows.slice(0, PAGE).map((r) => ({
        id: r.id, at: r.sent_at, ok: r.status === 'sent', test: false, title: r.store_label, client: r.client_name || '', period: { from: r.period_from, to: r.period_to },
        to: [r.wa_groups?.name || 'Unnamed group'], detail: r.detail || '', image: tab === 'client-weekly' ? 'weekly' : null,
      })),
    };
  }

  const kinds = tab === 'session' ? ['session'] : tab === 'team' ? ['daily', 'weekly', 'monthly'] : ['oli-direct'];
  let sel = db.from('wa_sends').select('id, kind, trigger, recipients, ok, detail, text, created_at, file_path')
    .eq('workspace_id', ws).in('kind', kinds).order('created_at', { ascending: false }).limit(PAGE + 1);
  if (before) sel = sel.lt('created_at', before);
  const { data, error } = await sel;
  if (error) throw error;
  const rows = (data || []) as any[];
  const page = rows.slice(0, PAGE);
  const names = await namesFor(ws, page.flatMap((r) => (Array.isArray(r.recipients) ? r.recipients : [])));
  return {
    tab, more: rows.length > PAGE,
    sends: page.map((r) => ({
      id: r.id, at: r.created_at, ok: !!r.ok, test: r.trigger === 'test', title: titleOf(r.text) || r.kind, client: '', period: null,
      to: recipientNames(r.recipients, names), detail: r.detail || '', image: r.kind === 'session' && r.file_path ? 'session' : null,
    })),
  };
}

async function namesFor(ws: string, recipients: unknown[]): Promise<Map<string, string>> {
  const ids = [...new Set(recipients.map((r) => String(r ?? '').replace(/@g\.us$/, '')).filter(Boolean))];
  const names = new Map<string, string>();
  if (!ids.length) return names;
  const db = createAdminClient();
  const [g, r, e] = await Promise.all([
    db.from('wa_groups').select('wa_id, name').eq('workspace_id', ws).in('wa_id', ids),
    db.from('wa_recipients').select('phone, name').eq('workspace_id', ws).in('phone', ids),
    db.from('wa_store_extra_phones').select('phone, name').eq('workspace_id', ws).in('phone', ids),
  ]);
  for (const x of (e.data || []) as any[]) if (x.name) names.set(x.phone, x.name);
  for (const x of (g.data || []) as any[]) if (x.name) names.set(x.wa_id, x.name);
  for (const x of (r.data || []) as any[]) if (x.name) names.set(x.phone, x.name);
  return names;
}

/** The report as the client got it: a weekly report drawn from its saved numbers, or the saved copy of a session report. Null when there is none. */
export async function oliImage(ws: string, id: string, type: string | null): Promise<{ bytes: Uint8Array; mime: string } | null> {
  const db = createAdminClient();
  if (type === 'weekly') {
    const { data } = await db.from('wa_outbox').select('payload').eq('id', id).eq('workspace_id', ws).eq('kind', 'client-weekly').maybeSingle();
    const p = data?.payload as WeeklyPayload | null | undefined;
    return p?.cur ? { bytes: new Uint8Array(await renderWeeklyJpeg(p)), mime: 'image/jpeg' } : null;
  }
  if (type !== 'session') return null;
  const { data } = await db.from('wa_sends').select('file_path').eq('id', id).eq('workspace_id', ws).eq('kind', 'session').maybeSingle();
  if (!data?.file_path) return null;
  const { data: file } = await db.storage.from('wa-files').download(data.file_path);
  return file ? { bytes: new Uint8Array(await file.arrayBuffer()), mime: data.file_path.endsWith('.pdf') ? 'application/pdf' : 'image/jpeg' } : null;
}
