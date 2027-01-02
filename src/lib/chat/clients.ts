import { createAdminClient } from '@/lib/api/supabase-admin';
import { isFounderEmail } from '@/lib/auth/founders';
import { fetchDeviceStatus } from '@/lib/wa/fonnte-device';
import type { ParsedWaMessage } from '@/lib/wa/parse-webhook';
import { forget, memo } from './cache';
import { salesWorkspaceId } from './auth';
import { cleanClient, cleanClientUser, clientCodeIn, HOME_CODE, makeCode, routeExpiry, sharedLink, type NumberMode } from './clients-rules';
import { staffOf } from './staff-commands';

/** The clients of the chat dashboard (server only): the list, who may sign in, their number, and which client a person on Fefe's shared number belongs to. */

type Fail = { ok: false; status: number; error: string };
const fail = (status: number, error: string): Fail => ({ ok: false, status, error });
const ERP_URL = 'https://erp.profesoronline.id';

export interface ClientUser { id: string; name: string; email: string; phone: string; active: boolean; lastSeenAt: string | null; lastLinkAt: string | null }
export interface ClientRow {
  id: string; name: string; code: string; mode: NumberMode; status: 'active' | 'paused'; phone: string | null; link: string | null; connected: boolean; webhookUrl: string | null;
  fefeOn: boolean; replies: number; replyLimit: number; products: number; documents: number; chats: number; users: ClientUser[]; createdAt: string;
  /** the same client in Digital Ads, when connected */ ads: { name: string; since: string; sent: number; waiting: number; error: string | null } | null;
}

const monthStart = (now = new Date()) => { const d = new Date(now.getTime() + 7 * 3600_000); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) - 7 * 3600_000).toISOString(); };

/** Fefe's own WhatsApp number (our sales number). */
export const fefePhone = () => memo('fefe-phone', 60_000, async () => {
  const ws = await salesWorkspaceId();
  if (!ws) return null;
  const { data } = await createAdminClient().from('wa_devices').select('phone').eq('workspace_id', ws).eq('role', 'sales').eq('active', true).eq('is_client', false);
  return ((data || []) as Array<{ phone: string }>).map((d) => d.phone).find((p) => /^\d{9,15}$/.test(p)) ?? null;
});

export async function aiRepliesThisMonth(ws: string): Promise<number> {
  const { count, error } = await createAdminClient().from('wa_bot_log').select('id', { count: 'exact', head: true }).eq('workspace_id', ws).eq('ok', true).gte('created_at', monthStart());
  if (error) throw new Error(error.message);
  return count ?? 0;
}

export async function listClients(): Promise<ClientRow[]> {
  const db = createAdminClient();
  const { data: rows, error } = await db.from('chat_clients').select('*').order('name');
  if (error) throw new Error(error.message);
  const ids = ((rows || []) as any[]).map((r) => r.workspace_id as string);
  if (!ids.length) return [];
  const [fefe, { data: users }, { data: devs }, { data: cfgs }] = await Promise.all([
    fefePhone(),
    db.from('chat_client_users').select('id, workspace_id, name, email, phone, active, last_seen_at, last_link_at').in('workspace_id', ids).order('name'),
    db.from('wa_devices').select('workspace_id, phone, webhook_secret').in('workspace_id', ids).eq('role', 'sales').eq('is_client', true),
    db.from('wa_bot_config').select('workspace_id, enabled').in('workspace_id', ids),
  ]);
  const count = async (table: string, ws: string, more: (q: any) => any = (q) => q) => (await more(db.from(table).select('*', { count: 'exact', head: true }).eq('workspace_id', ws))).count ?? 0;
  return Promise.all(((rows || []) as any[]).map(async (r) => {
    const ws = r.workspace_id as string;
    const dev = ((devs || []) as any[]).find((d) => d.workspace_id === ws);
    const own = r.number_mode === 'own';
    const [replies, products, documents, chats] = await Promise.all([
      aiRepliesThisMonth(ws), count('chat_products', ws, (q) => q.eq('active', true)), count('ai_bible_docs', ws, (q) => q.eq('active', true)), count('wa_groups', ws, (q) => q.eq('is_group', false)),
    ]);
    const [sent, waiting, bad] = r.ads_connected_at ? await Promise.all([
      count('chat_ads_queue', ws, (q) => q.not('sent_at', 'is', null)), count('chat_ads_queue', ws, (q) => q.eq('waiting', true)),
      db.from('chat_ads_queue').select('last_error').eq('workspace_id', ws).eq('waiting', true).not('last_error', 'is', null).limit(1).maybeSingle(),
    ]) : [0, 0, null];
    return {
      id: ws, name: r.name, code: r.code, mode: r.number_mode, status: r.status, phone: own ? dev?.phone ?? null : fefe, link: !own && fefe ? sharedLink(fefe, r.name, r.code) : null,
      connected: own ? !!r.token_set_at : !!fefe, webhookUrl: own && dev ? `${ERP_URL}/api/wa/webhook/${dev.webhook_secret}` : null,
      fefeOn: !!((cfgs || []) as any[]).find((c) => c.workspace_id === ws)?.enabled, replies, replyLimit: r.reply_limit, products, documents, chats, createdAt: r.created_at,
      ads: r.ads_connected_at ? { name: r.ads_client_name, since: r.ads_connected_at, sent, waiting, error: (bad?.data as any)?.last_error ?? null } : null,
      users: ((users || []) as any[]).filter((u) => u.workspace_id === ws).map((u) => ({ id: u.id, name: u.name, email: u.email, phone: u.phone, active: u.active, lastSeenAt: u.last_seen_at, lastLinkAt: u.last_link_at })),
    } as ClientRow;
  }));
}

const clientOf = async (ws: string) => (await createAdminClient().from('chat_clients').select('*').eq('workspace_id', ws).maybeSingle()).data as any | null;

/** A number that is already one of ours, or another client's own number, cannot be taken. */
async function numberTaken(phone: string, exceptWs?: string): Promise<boolean> {
  const { data, error } = await createAdminClient().from('wa_devices').select('workspace_id').eq('phone', phone);
  if (error) throw new Error(error.message);
  return ((data || []) as Array<{ workspace_id: string }>).some((d) => d.workspace_id !== exceptWs);
}

export async function createClientCompany(input: unknown, by: string): Promise<{ ok: true; id: string } | Fail> {
  const c = cleanClient(input);
  if (!c.ok) return fail(400, c.error);
  if (c.phone && (await numberTaken(c.phone))) return fail(409, 'That WhatsApp number is already in use here.');
  const phone = c.phone ?? (await fefePhone());
  if (!phone) return fail(409, 'Fefe\'s number was not found, so a client cannot share it yet.');
  const db = createAdminClient();
  for (let i = 0; i < 4; i++) {
    const { data, error } = await db.rpc('chat_client_create', { p_name: c.name, p_code: makeCode(c.name), p_mode: c.mode, p_phone: phone, p_by: by });
    if (!error) return { ok: true, id: String(data) };
    if (error.code !== '23505') return fail(500, 'The client could not be saved.');            // 23505: the code exists already, try another
  }
  return fail(500, 'The client could not be saved.');
}

/** Name, own or shared number, pause, and the monthly AI limit. */
export async function updateClient(ws: string, i: any): Promise<{ ok: true } | Fail> {
  const now = await clientOf(ws);
  if (!now) return fail(404, 'Client not found.');
  const db = createAdminClient();
  const row: Record<string, unknown> = {};
  if (i?.status !== undefined) { if (!['active', 'paused'].includes(i.status)) return fail(400, 'status must be active or paused.'); row.status = i.status; }
  if (i?.replyLimit !== undefined) { const n = Number(i.replyLimit); if (!Number.isInteger(n) || n < 0 || n > 100000) return fail(400, 'The AI limit must be 0 to 100,000 replies a month.'); row.reply_limit = n; }
  if (i?.name !== undefined || i?.mode !== undefined || i?.phone !== undefined) {
    const { data: dev } = await db.from('wa_devices').select('id, phone').eq('workspace_id', ws).eq('role', 'sales').eq('is_client', true).maybeSingle();
    const c = cleanClient({ name: i.name ?? now.name, mode: i.mode ?? now.number_mode, phone: i.phone ?? (now.number_mode === 'own' ? (dev as any)?.phone : '') });
    if (!c.ok) return fail(400, c.error);
    if (c.phone && (await numberTaken(c.phone, ws))) return fail(409, 'That WhatsApp number is already in use here.');
    const phone = c.phone ?? (await fefePhone());
    if (!phone || !dev) return fail(409, 'The number of this client was not found.');
    row.name = c.name; row.number_mode = c.mode;
    if (phone !== (dev as any).phone) {
      row.token_set_at = null;                                                                  // another number needs its own key
      const { error } = await db.from('wa_devices').update({ phone }).eq('id', (dev as any).id);
      if (error) return fail(500, 'The number could not be saved.');
    }
  }
  if (!Object.keys(row).length) return fail(400, 'Nothing to change.');
  const { error } = await db.from('chat_clients').update(row).eq('workspace_id', ws);
  if (error) return fail(500, 'The client could not be saved.');
  if (row.name) await db.from('workspaces').update({ name: row.name }).eq('id', ws).eq('is_client', true);
  forget('sendkey:'); forget('user:'); forget(`devices:${ws}`);
  return { ok: true };
}

/** The Fonnte key of a client's own number. Checked with Fonnte first, then stored encrypted; it is never shown again. */
export async function saveClientToken(ws: string, raw: unknown): Promise<{ ok: true; deviceStatus: string } | Fail> {
  const token = String(raw ?? '').trim();
  if (!/^[\x21-\x7e]{8,200}$/.test(token)) return fail(400, 'Paste the device token from Fonnte.');
  const c = await clientOf(ws);
  if (!c) return fail(404, 'Client not found.');
  if (c.number_mode !== 'own') return fail(409, 'This client shares Fefe\'s number, so it needs no key.');
  const d = await fetchDeviceStatus({ token });
  if (!d.ok) return fail(400, 'Fonnte did not accept this token. Copy the token of the client\'s device and try again.');
  const { error } = await createAdminClient().rpc('chat_client_set_token', { p_ws: ws, p_token: token });
  if (error) { console.error('client token not saved', error.code); return fail(500, 'The key could not be saved.'); }
  forget('sendkey:');
  return { ok: true, deviceStatus: d.status };
}

/** True when this account or address belongs to our own team: such a person signs in to the ERP, never with a client link. */
export async function isTeamAccount(email: string, userId?: string): Promise<boolean> {
  if (isFounderEmail(email)) return true;
  const db = createAdminClient();
  const [a, b] = await Promise.all([
    db.from('workspace_members').select('id').ilike('email', email.replace(/[\\%_]/g, (x) => `\\${x}`)).limit(1),
    userId ? db.from('workspace_members').select('id').eq('user_id', userId).limit(1) : Promise.resolve({ data: [], error: null }),
  ]);
  if (a.error || b.error) throw new Error('team check failed');
  return !!(a.data?.length || b.data?.length);
}

/** Adds someone who may sign in. Their account is created here: an address that already has an account is refused, so nobody can take a seat by registering first. */
export async function addClientUser(ws: string, input: unknown): Promise<{ ok: true; id: string } | Fail> {
  const u = cleanClientUser(input);
  if (!u.ok) return fail(400, u.error);
  if (!(await clientOf(ws))) return fail(404, 'Client not found.');
  if (await isTeamAccount(u.email)) return fail(409, 'This email belongs to our own team. Use the client\'s email.');
  const db = createAdminClient();
  const { data: same } = await db.from('chat_client_users').select('id').or(`email.eq.${u.email},phone.eq.${u.phone}`).limit(1);
  if (same?.length) return fail(409, 'This email or WhatsApp number is already on the client list.');
  const { data: made, error } = await db.auth.admin.createUser({ email: u.email, email_confirm: true, user_metadata: { full_name: u.name }, app_metadata: { chat_client: true } });
  if (error || !made?.user) return fail(409, 'This email already has an account here. Use another email for the dashboard.');
  const { data: row, error: e2 } = await db.from('chat_client_users').insert({ workspace_id: ws, user_id: made.user.id, name: u.name, email: u.email, phone: u.phone }).select('id').single();
  if (e2 || !row) { await db.auth.admin.deleteUser(made.user.id); return fail(500, 'The person could not be saved.'); }      // the account made a moment ago, and only that one
  return { ok: true, id: (row as any).id };
}

/** Takes someone's access away, or gives it back. A session that is still open is refused within a minute. */
export async function setClientUserActive(ws: string, userRowId: string, active: boolean): Promise<{ ok: true } | Fail> {
  const { data, error } = await createAdminClient().from('chat_client_users').update({ active }).eq('id', userRowId).eq('workspace_id', ws).select('id').maybeSingle();
  if (error) return fail(500, 'Could not save.');
  forget('user:');
  return data ? { ok: true } : fail(404, 'Person not found.');
}

// ---------------------------------------------------------------- Fefe's shared number
export interface ClientDevice { id: string; workspace_id: string; phone: string; role: string; is_client: boolean }

/**
 * A private message on OUR sales number: does it belong to a client that shares the number? The code in the message decides, and the person stays with that client
 * for 30 days after their last message. Null: it is ours. Throws when the database cannot say, so the webhook is retried instead of guessing.
 */
export async function sharedClientFor(home: { workspace_id: string; phone: string }, m: ParsedWaMessage, now = new Date()): Promise<ClientDevice | null> {
  if (m.isGroup || m.isFromMe || !/^\d+$/.test(m.chatId)) return null;
  const db = createAdminClient();
  const code = clientCodeIn(m.body);
  if (code === HOME_CODE) { const { error } = await db.from('chat_shared_routes').delete().eq('wa_id', m.chatId); if (error) throw new Error(error.message); return null; }
  let ws: string | null = null;
  if (code) {
    const { data, error } = await db.from('chat_clients').select('workspace_id').eq('code', code).eq('number_mode', 'shared').maybeSingle();
    if (error) throw new Error(error.message);
    ws = (data as any)?.workspace_id ?? null;
  }
  if (!ws) {
    const { data, error } = await db.from('chat_shared_routes').select('workspace_id, expires_at, chat_clients!inner(number_mode)').eq('wa_id', m.chatId).gt('expires_at', now.toISOString()).maybeSingle();
    if (error) throw new Error(error.message);
    const c = (data as any)?.chat_clients; const mode = (Array.isArray(c) ? c[0] : c)?.number_mode;
    ws = mode === 'shared' ? (data as any).workspace_id : null;
  }
  if (!ws) return null;
  const { data: dev, error: dErr } = await db.from('wa_devices').select('id, workspace_id, phone, role, is_client').eq('workspace_id', ws).eq('phone', home.phone).eq('is_client', true).eq('active', true).maybeSingle();
  if (dErr) throw new Error(dErr.message);
  if (!dev) return null;
  const team = !!(await staffOf(home.workspace_id, m.chatId).catch(() => null));
  const { error: rErr } = await db.from('chat_shared_routes').upsert({ wa_id: m.chatId, workspace_id: ws, expires_at: routeExpiry(now, team).toISOString() }, { onConflict: 'wa_id' });
  if (rErr) throw new Error(rErr.message);
  return dev as ClientDevice;
}

/** May Fefe answer for this client now? Not when the client is paused, or the month's AI replies are used up. */
export async function clientMayReply(ws: string): Promise<boolean> {
  const c = await clientOf(ws);
  return !!c && c.status === 'active' && (await aiRepliesThisMonth(ws)) < c.reply_limit;
}
