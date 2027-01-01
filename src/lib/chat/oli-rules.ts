/** Oli's side of the chat dashboard (the admin number: client reports and team reports). Pure rules, no database. */

/** Who may open Oli's pages: the people who run the client reports. A salesperson sees Fefe only. */
export const OLI_ROLES = ['founder', 'superadmin', 'admin'] as const;

export const SEND_TABS = ['session', 'client-weekly', 'client-monthly', 'team', 'direct'] as const;
export type SendTab = (typeof SEND_TABS)[number];
/** The company's own performance reports and the founder's direct messages are for the BOD only. */
export const BOD_TABS: readonly SendTab[] = ['team', 'direct'];

export const sendTab = (v: string | null | undefined): SendTab => ((SEND_TABS as readonly string[]).includes(v || '') ? (v as SendTab) : 'session');
export const mayOpenTab = (tab: SendTab, isBod: boolean) => isBod || !BOD_TABS.includes(tab);

/** A cursor from the URL: a date that can be read, else nothing (the newest page). */
export function validCursor(v: string | null | undefined): string | null {
  if (!v) return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? v : null;
}

/** "2026-12-21" when it is a real date, else null. */
export function validDay(v: string | null | undefined): string | null {
  if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const d = new Date(`${v}T12:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === v ? v : null;
}

/** The first line of a message without WhatsApp bold marks: the title of a send. Later lines can hold signed links, so they are never used here. */
export const titleOf = (text: string | null | undefined): string => (String(text || '').split(/\r?\n/).find((l) => l.trim()) || '').replace(/\*/g, '').trim().slice(0, 140);

/** Who a send went to, in words: the group's or person's name when we know it, else only the last 4 digits. */
export function recipientNames(recipients: unknown, names: Map<string, string>): string[] {
  if (!Array.isArray(recipients)) return [];
  return recipients.map((r) => {
    const key = String(r ?? '').replace(/@g\.us$/, '');
    return names.get(key) || (/@g\.us$/.test(String(r)) ? 'Unnamed group' : `Number ending ${key.slice(-4)}`);
  });
}

export interface WeekRow { id: string; store_label: string; client_name: string | null; group_id: string | null; status: string; detail: string | null }
export interface Attention { id: string; store: string; client: string; why: 'failed' | 'no_group' | 'waiting' }

/** What an admin still has to do for the week: failed first, then reports without a group, then drafts waiting for approval. */
export function weekSummary(rows: WeekRow[]): { total: number; sent: number; waiting: number; failed: number; skipped: number; attention: Attention[] } {
  const n = (s: string) => rows.filter((r) => r.status === s).length;
  const rank = { failed: 0, no_group: 1, waiting: 2 } as const;
  const attention = rows
    .filter((r) => r.status === 'failed' || r.status === 'draft')
    .map((r): Attention => ({ id: r.id, store: r.store_label, client: r.client_name || '', why: r.status === 'failed' ? 'failed' : r.group_id ? 'waiting' : 'no_group' }))
    .sort((a, b) => rank[a.why] - rank[b.why] || a.store.localeCompare(b.store));
  return { total: rows.length, sent: n('sent'), waiting: n('draft') + n('sending'), failed: n('failed'), skipped: n('skipped'), attention };
}

/** The last n dates up to today, oldest first. */
export const lastDays = (today: string, n: number): string[] =>
  Array.from({ length: n }, (_, i) => new Date(Date.parse(`${today}T12:00:00Z`) - (n - 1 - i) * 86400000).toISOString().slice(0, 10));
