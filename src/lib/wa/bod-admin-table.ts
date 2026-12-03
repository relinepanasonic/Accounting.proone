import { createAdminClient } from '@/lib/api/supabase-admin';
import { getDashboardUploadLogRange, getRelineUploadLogRange } from '@/lib/integrations/dashboard-uploads';
import { buildMonthTable, monthFetchRange, monthWeeks, normalizeLogs, storeKey, type MonthStoreRow } from '@/lib/integrations/upload-performance';
import { buildChecklist } from '@/lib/integrations/upload-checklist';
import { reportLabel } from '@/lib/integrations/report-label';
import { lastFullWeek } from './weekly';

/** The Admin > Performance table for the BOD report: per store the files of each week (n of 5), whether the report was sent, and the status. */
export interface AdminTableCell { count: number | null; sent: boolean }
export interface AdminTableRow { client: string; store: string; project: string; admin: string; cells: AdminTableCell[]; status: 'late' | 'on_schedule' | null }
export interface AdminTable { year: number; month: number; weeks: Array<{ monday: string; sunday: string }>; rows: AdminTableRow[] }

export const PROJECT_SHORT: Record<string, string> = { profesor: 'ProOne', reline: 'Reline', alpha: 'Alpha', light: 'Light' };

/** Pure: the table rows from the month rows. Late stores first, then by admin and store. A week with nothing due and nothing uploaded is null. */
export function adminTableRows(table: MonthStoreRow[], weeks: Array<{ monday: string }>, picOf: (r: MonthStoreRow) => string, sent: (label: string, monday: string) => boolean): AdminTableRow[] {
  return table.map((r) => ({
    client: r.client === '-' ? '' : r.client, store: r.store, project: PROJECT_SHORT[r.project] || r.project, admin: picOf(r),
    cells: weeks.map((w, i) => ({ count: r.weekFiles[i] ? buildChecklist(r.weekFiles[i]).count : null, sent: sent(reportLabel(r), w.monday) })),
    status: r.status,
  })).sort((a, b) => (a.status === 'late' ? 0 : 1) - (b.status === 'late' ? 0 : 1) || a.admin.localeCompare(b.admin) || a.store.localeCompare(b.store));
}

/** The month shown is the month of the last full week (so the first days of a month still show the weeks that ended). */
export async function loadAdminTable(reportDay: string): Promise<AdminTable | null> {
  const monday = lastFullWeek(reportDay).from;
  const year = Number(monday.slice(0, 4));
  const month = Number(monday.slice(5, 7));
  const range = monthFetchRange(year, month, reportDay);
  const [prof, reline] = await Promise.all([getDashboardUploadLogRange(range.from, range.to), getRelineUploadLogRange(range.from, range.to)]);
  const { rows, assigned, errors } = normalizeLogs(prof, reline);
  if (!rows.length && errors.length) return null;

  const db = createAdminClient();
  const weeks = monthWeeks(year, month);
  const [{ data: clients }, { data: churned }, { data: outbox }] = await Promise.all([
    db.from('clients').select('id, name, company_name, store_name').limit(5000),
    db.from('invoices').select('client_id').eq('client_status', 'churn'),
    db.from('wa_outbox').select('store_label, period_from').eq('kind', 'client-weekly').eq('status', 'sent').gte('period_from', weeks[0].monday),
  ]);
  const gone = new Set((churned || []).map((c: any) => c.client_id));
  const known: Array<{ key: string; name: string; id: string }> = [];
  for (const c of (clients || []) as any[]) for (const v of [c.store_name, c.company_name, c.name]) if (v && storeKey(String(v)).length >= 4) known.push({ key: storeKey(String(v)), name: c.name, id: c.id });
  const find = (store: string) => {
    const k = storeKey(store);
    return known.find((x) => x.key === k) || known.find((x) => x.key.length >= 5 && k.length >= 5 && (k.includes(x.key) || x.key.includes(k)));
  };
  const table = buildMonthTable(rows, assigned, year, month, (s) => find(s)?.name || '', new Date(`${reportDay}T19:00:00+07:00`))
    .filter((r) => { const hit = find(r.store); return !(hit && gone.has(hit.id)); });
  const pic = new Map(assigned.map((a) => [`${a.project}|${storeKey(a.store)}`, a.pic]));
  const uploader = new Map<string, string>(); // the last admin who uploaded for the store, when the apps assign nobody
  for (const r of [...rows].reverse()) uploader.set(`${r.project}|${storeKey(r.store)}`, r.admin);
  const sentSet = new Set((outbox || []).map((o: any) => `${o.store_label}|${o.period_from}`));
  return {
    year, month, weeks,
    rows: adminTableRows(table, weeks, (r) => pic.get(`${r.project}|${storeKey(r.store)}`) || uploader.get(`${r.project}|${storeKey(r.store)}`) || '-', (l, m) => sentSet.has(`${l}|${m}`)),
  };
}
