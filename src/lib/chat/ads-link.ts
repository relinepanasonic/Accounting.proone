import { createAdminClient } from '@/lib/api/supabase-admin';
import { adsBody, leadRef, saleAmount } from './ads-link-rules';

/**
 * A client of the chat dashboard, connected to the same client in Digital Ads (digitalads.profesoronline.id). Its key belongs to one client there, so the
 * key itself says where a lead goes: nothing is matched by name. Leads and sales wait in chat_ads_queue until Digital Ads accepted them.
 */
const ADS_URL = 'https://digitalads.profesoronline.id/api/meta/wa-sales/webhook';
const TIMEOUT_MS = 8000;
const MAX_TRIES = 12;
type Fail = { ok: false; status: number; error: string };
const fail = (status: number, error: string): Fail => ({ ok: false, status, error });
const headers = (key: string) => ({ Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' });

/** Which client in Digital Ads this key belongs to. */
async function whoHasKey(key: string): Promise<{ ok: true; id: string; name: string } | Fail> {
  try {
    const r = await fetch(ADS_URL, { headers: headers(key), cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (r.status === 401) return fail(400, 'Digital Ads does not know this key. Copy the Workspace Secret again, with the right client chosen.');
    const w = r.ok ? (await r.json())?.workspace : null;
    if (w?.id) return { ok: true, id: String(w.id).slice(0, 100), name: String(w.name || 'No name').slice(0, 100) };
  } catch { /* said below */ }
  return fail(502, 'Digital Ads did not answer. Try again in a moment.');
}

/** First call: says which client the key belongs to and saves nothing. Second call, with that id as `confirmId`: connects. */
export async function connectAds(ws: string, input: any): Promise<{ ok: true; found: { id: string; name: string }; connected: boolean } | Fail> {
  const key = String(input?.key ?? '').trim();
  if (!/^[\x21-\x7e]{16,200}$/.test(key)) return fail(400, 'Paste the Workspace Secret from Digital Ads.');
  const db = createAdminClient();
  const { data: c, error } = await db.from('chat_clients').select('workspace_id').eq('workspace_id', ws).maybeSingle();
  if (error) return fail(500, 'Could not read the client.');
  if (!c) return fail(404, 'Client not found.');
  const who = await whoHasKey(key);
  if (!who.ok) return who;
  const found = { id: who.id, name: who.name };
  const { data: other } = await db.from('chat_clients').select('name').eq('ads_client_id', who.id).neq('workspace_id', ws).limit(1);
  if (other?.length) return fail(409, `${who.name} in Digital Ads is already connected to ${(other[0] as any).name}.`);
  if (input?.confirmId !== who.id) return { ok: true, found, connected: false };
  const { error: e2 } = await db.rpc('chat_client_set_ads', { p_ws: ws, p_key: key, p_ads_id: who.id, p_ads_name: who.name });
  if (e2) { console.error('digital ads not connected', e2.code); return fail(500, 'The connection could not be saved.'); }
  return { ok: true, found, connected: true };
}

export async function disconnectAds(ws: string): Promise<{ ok: true } | Fail> {
  const { error } = await createAdminClient().rpc('chat_client_clear_ads', { p_ws: ws });
  return error ? fail(500, 'Could not disconnect.') : { ok: true };
}

const connectedAt = async (ws: string): Promise<string | null> => {
  const { data, error } = await createAdminClient().from('chat_clients').select('ads_connected_at').eq('workspace_id', ws).maybeSingle();
  if (error) throw new Error(error.message);
  return (data as any)?.ads_connected_at ?? null;
};

// ---------------------------------------------------------------- what happens in a chat
/** A customer wrote. The first time, when that was after the client was connected, they are a new lead; an older chat is not reported as new. */
export async function reportLead(ws: string, groupId: string): Promise<void> {
  try {
    const since = await connectedAt(ws);
    if (!since) return;
    const db = createAdminClient();
    const { data: st } = await db.from('chat_state').select('first_message_at').eq('group_id', groupId).eq('workspace_id', ws).maybeSingle();
    const first = (st as any)?.first_message_at;
    if (!first || Date.parse(first) < Date.parse(since)) return;
    const { error } = await db.rpc('chat_ads_mark', { p_ws: ws, p_group: groupId, p_ref: leadRef(groupId), p_only_new: true });
    if (error) throw new Error(error.message);
    await flushAds(ws);
  } catch (e) { console.error('digital ads: lead not reported', groupId, e); }
}

/** The chat was marked "not a lead", or given back. Only said when Digital Ads already knows this lead. */
export async function reportIgnored(ws: string, groupId: string): Promise<void> {
  try {
    if (!(await connectedAt(ws))) return;
    const db = createAdminClient(); const ref = leadRef(groupId);
    const { data } = await db.from('chat_ads_queue').select('ref').eq('ref', ref).eq('workspace_id', ws).maybeSingle();
    if (data) await mark(ws, groupId, ref);
  } catch (e) { console.error('digital ads: change not reported', groupId, e); }
}
async function mark(ws: string, groupId: string, ref: string) {
  const { error } = await createAdminClient().rpc('chat_ads_mark', { p_ws: ws, p_group: groupId, p_ref: ref, p_only_new: false });
  if (error) throw new Error(error.message);
  await flushAds(ws);
}

// ---------------------------------------------------------------- sales
export interface ChatSale { id: string; amount: number; product: string | null; soldBy: string | null; soldAt: string }
export async function salesOf(ws: string, groupId: string): Promise<ChatSale[]> {
  const { data, error } = await createAdminClient().from('chat_sales').select('id, amount, product, sold_by, sold_at').eq('workspace_id', ws).eq('group_id', groupId).is('cancelled_at', null).order('sold_at', { ascending: false });
  if (error) throw new Error(error.message);
  return ((data || []) as any[]).map((s) => ({ id: s.id, amount: Number(s.amount), product: s.product, soldBy: s.sold_by, soldAt: s.sold_at }));
}

const ownChat = async (ws: string, groupId: string) => !!(await createAdminClient().from('wa_groups').select('id').eq('id', groupId).eq('workspace_id', ws).maybeSingle()).data;

export async function addSale(ws: string, groupId: string, input: any, by: string): Promise<{ ok: true; ref: string } | Fail> {
  const amount = saleAmount(input?.amount);
  if (!amount) return fail(400, 'Write the amount in Rupiah, like 150.000.');
  if (!(await ownChat(ws, groupId))) return fail(404, 'Chat not found.');
  const product = String(input?.product ?? '').replace(/\s+/g, ' ').trim().slice(0, 120) || null;
  const { data, error } = await createAdminClient().rpc('chat_sale_add', { p_ws: ws, p_group: groupId, p_amount: amount, p_product: product, p_by: by });
  if (error) { console.error('sale not saved', error.code); return fail(500, 'The sale could not be saved.'); }
  const row = Array.isArray(data) ? data[0] : data;
  return row ? { ok: true, ref: row.ref } : fail(409, 'This amount was saved a moment ago. Wait a minute if it is really a second sale.');
}

export async function cancelSale(ws: string, groupId: string, saleId: unknown, by: string): Promise<{ ok: true; ref: string } | Fail> {
  if (!/^[0-9a-f-]{36}$/i.test(String(saleId ?? ''))) return fail(404, 'Sale not found.');
  const { data, error } = await createAdminClient().from('chat_sales').update({ cancelled_at: new Date().toISOString(), cancelled_by: by }).eq('id', saleId).eq('workspace_id', ws).eq('group_id', groupId).is('cancelled_at', null).select('ref').maybeSingle();
  if (error) return fail(500, 'The sale could not be cancelled.');
  return data ? { ok: true, ref: (data as any).ref } : fail(404, 'Sale not found.');
}

/** After a sale was saved or cancelled. */
export async function reportSale(ws: string, groupId: string, ref: string): Promise<void> {
  try { if (await connectedAt(ws)) await mark(ws, groupId, ref); } catch (e) { console.error('digital ads: sale not reported', ref, e); }
}

// ---------------------------------------------------------------- sending
/** Sends what is waiting: of one client, or of all (the daily timer, which also tries again what was given up on). Never throws. */
export async function flushAds(ws?: string): Promise<{ sent: number; failed: number }> {
  const out = { sent: 0, failed: 0 };
  try {
    const db = createAdminClient();
    let q = db.from('chat_ads_queue').select('ref, workspace_id, group_id, version, tries').eq('waiting', true).order('updated_at').limit(ws ? 10 : 200);
    if (ws) q = q.eq('workspace_id', ws).lt('tries', MAX_TRIES);
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    const keys = new Map<string, string | null>(); const stopped = new Set<string>();
    for (const r of (data || []) as any[]) {
      if (stopped.has(r.workspace_id)) continue;                     // Digital Ads is down or refused this key: the rest stays waiting
      if (!keys.has(r.workspace_id)) { const k = await db.rpc('chat_client_ads_key', { p_ws: r.workspace_id }); keys.set(r.workspace_id, k.error ? null : (k.data as string | null)); }
      const key = keys.get(r.workspace_id);
      const problem = key ? await send(key, r).catch((e) => (e instanceof Error ? e.message : String(e))) : 'No key.';
      // only when nothing changed while it was being sent; otherwise it stays waiting and the newer state goes next
      await db.from('chat_ads_queue').update(problem ? { tries: r.tries + 1, last_error: problem.slice(0, 200) } : { waiting: false, tries: 0, last_error: null, sent_at: new Date().toISOString() }).eq('ref', r.ref).eq('version', r.version);
      if (problem) { out.failed++; if (!/^HTTP 4(00|22)/.test(problem)) stopped.add(r.workspace_id); } else out.sent++;
    }
  } catch (e) { console.error('digital ads: queue failed', e); }
  return out;
}

/** Null when Digital Ads accepted it, else what went wrong. */
async function send(key: string, r: { ref: string; workspace_id: string; group_id: string }): Promise<string | null> {
  const db = createAdminClient();
  const [g, st, sale] = await Promise.all([
    db.from('wa_groups').select('name, created_at').eq('id', r.group_id).eq('workspace_id', r.workspace_id).maybeSingle(),
    db.from('chat_state').select('first_message, first_message_at, ignored').eq('group_id', r.group_id).maybeSingle(),
    db.from('chat_sales').select('amount, product, sold_at').eq('ref', r.ref).eq('workspace_id', r.workspace_id).is('cancelled_at', null).maybeSingle(),
  ]);
  if (g.error || st.error || sale.error || !g.data) return 'The chat could not be read.';
  const s = st.data as any; const x = sale.data as any;
  const body = adsBody({
    ref: r.ref, groupId: r.group_id, name: /^\+?\d+$/.test((g.data as any).name ?? '') ? null : (g.data as any).name, firstMessage: s?.first_message ?? null, firstAt: s?.first_message_at ?? (g.data as any).created_at,
    ignored: s?.ignored === true, sale: x ? { amount: Number(x.amount), product: x.product, sold_at: x.sold_at } : null,
  });
  const res = await fetch(ADS_URL, { method: 'POST', headers: headers(key), body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
  return res.ok ? null : res.status === 401 ? 'Digital Ads refused the key. Connect it again.' : `HTTP ${res.status}`;
}
