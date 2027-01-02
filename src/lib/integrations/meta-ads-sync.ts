import { after } from 'next/server';
import { createAdminClient } from '@/lib/api/supabase-admin';
import { salesWorkspaceId } from '@/lib/chat/auth';
import { isMetaChat, phoneTail } from '@/lib/chat/channel';
import { metaDealBody, metaStatusOf, type MetaDealBody, type SyncDeal, type SyncInvoice, type SyncItem } from './meta-ads-rules';

/**
 * Sends the deals of WhatsApp leads to Meta Ads Engine (digitalads.profesoronline.id), which compares the sales with the ad spend. The rules are in
 * meta-ads-rules.ts. Only the deals of our own company: the secret belongs to one workspace there, so a client's deal would count as our sale.
 * Off while META_ADS_WEBHOOK_SECRET is not set. Nothing here ever throws or makes a chat reply wait.
 */
export const META_ADS_WEBHOOK_URL = 'https://digitalads.profesoronline.id/api/meta/wa-sales/webhook';
const TIMEOUT_MS = 8000;
const secret = () => (process.env.META_ADS_WEBHOOK_SECRET || '').trim();

/**
 * Call this after a deal's stage was saved. It runs after the response is sent and reads the deal at that moment, so the newest stage is what is
 * reported. The same deal is always sent under the same reference: sending it again updates it.
 */
export function syncDealToMetaAds(dealId: string | null | undefined): void {
  if (!dealId || !secret()) return;
  try { after(() => pushDeal(dealId)); } catch { void pushDeal(dealId); }   // outside a request (a script) there is no after()
}

/** The same for an invoice that was edited, or whose payment was taken back: its deal is sent again. Nothing happens for an invoice without a deal. */
export function syncInvoiceToMetaAds(invoiceId: string): void {
  if (!secret()) return;
  const run = async () => { const id = await dealIdOfInvoice(invoiceId); if (id) await pushDeal(id); };
  try { after(run); } catch { void run(); }
}

/** The deal of an invoice, or null. Read it before the invoice is deleted: the link is gone afterwards. */
export async function dealIdOfInvoice(invoiceId: string): Promise<string | null> {
  if (!secret()) return null;
  try {
    const { data } = await createAdminClient().from('crm_deals').select('id').eq('invoice_id', invoiceId).limit(1).maybeSingle();
    return (data as any)?.id ?? null;
  } catch (e) { console.error('meta ads sync: deal of invoice failed', e); return null; }
}

/** Reads the deal and sends it. True when Meta Ads Engine accepted it; false when it is not reported or could not be sent (logged). */
export async function pushDeal(dealId: string): Promise<boolean> {
  try {
    if (!secret()) return false;
    const body = await loadBody(dealId);
    if (!body) return false;
    const problem = (await send(body)) && (await send(body));               // one more try, then it is logged
    if (problem) console.error(`meta ads sync failed for deal ${dealId}: ${problem}`);
    return !problem;
  } catch (e) { console.error(`meta ads sync failed for deal ${dealId}`, e); return false; }
}

/** Null when it arrived, else what went wrong. */
async function send(body: MetaDealBody): Promise<string | null> {
  try {
    const res = await fetch(META_ADS_WEBHOOK_URL, {
      method: 'POST', headers: { Authorization: `Bearer ${secret()}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return res.ok ? null : `HTTP ${res.status} ${(await res.text()).slice(0, 200)}`;
  } catch (e) { return e instanceof Error ? e.message : String(e); }
}

async function loadBody(dealId: string): Promise<MetaDealBody | null> {
  const db = createAdminClient();
  const { data } = await db.from('crm_deals').select('id, workspace_id, client_id, invoice_id, stage, title, value, lead_name, salesman_name, created_at, stage_changed_at, invoice_requested_at, invoice_generated_at, paid_at, acc_approved_at').eq('id', dealId).maybeSingle();
  const deal = data as (SyncDeal & { workspace_id: string; client_id: string | null }) | null;
  if (!deal || !metaStatusOf(deal.stage)) return null;
  const ours = await salesWorkspaceId();
  if (!ours) throw new Error('our own company was not found (no active sales number)');
  if (deal.workspace_id !== ours) return null;                              // another company or a client of the chat dashboard

  const { data: client } = deal.client_id ? await db.from('clients').select('name, phone').eq('id', deal.client_id).maybeSingle() : { data: null };
  const chat = await chatOfDeal(db, deal, (client as any)?.phone);
  if (!chat) return null;                                                   // not a WhatsApp lead: it says nothing about the ads

  const [{ data: inv, error: invError }, { data: reqs }, first] = await Promise.all([
    deal.invoice_id ? db.from('invoices').select('total_amount, status').eq('id', deal.invoice_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
    db.from('invoice_requests').select('items').eq('deal_id', deal.id).neq('status', 'cancelled').order('requested_at', { ascending: false }).limit(1),
    firstContactOf(db, chat.groupId),
  ]);
  if (invError) throw new Error(`invoice not read: ${invError.message}`);          // not the same as an invoice that is gone
  return metaDealBody({
    deal, waId: chat.waId, clientName: (client as any)?.name, firstMessage: first.message, channel: first.channel,
    items: ((reqs as any[] | null)?.[0]?.items || []) as SyncItem[],
    invoice: inv as SyncInvoice | null,
  });
}

/** The WhatsApp chat this deal came from: the chat linked to it, else the sales number's chat with the client's phone number. */
async function chatOfDeal(db: any, deal: { id: string; workspace_id: string }, phone: string | null | undefined): Promise<{ groupId: string; waId: string } | null> {
  const { data: st } = await db.from('chat_state').select('group_id').eq('deal_id', deal.id).limit(1).maybeSingle();
  if (st?.group_id) {
    const { data: g } = await db.from('wa_groups').select('id, wa_id').eq('id', st.group_id).maybeSingle();
    if (g) return isMetaChat(g.wa_id) ? null : { groupId: g.id, waId: String(g.wa_id) };
  }
  const tail = phoneTail(phone);
  if (tail.length < 8) return null;
  const { data: devices } = await db.from('wa_devices').select('id').eq('workspace_id', deal.workspace_id).eq('role', 'sales');
  const ids = ((devices || []) as Array<{ id: string }>).map((d) => d.id);
  if (!ids.length) return null;
  const { data: g } = await db.from('wa_groups').select('id, wa_id').eq('workspace_id', deal.workspace_id).eq('is_group', false).in('device_id', ids).like('wa_id', `%${tail}`).limit(1).maybeSingle();
  return g && !isMetaChat(g.wa_id) ? { groupId: g.id, waId: String(g.wa_id) } : null;
}

/** The lead's first message (it may carry the ad's tag) and where the lead came from, as the chat dashboard's Sources page found it. */
async function firstContactOf(db: any, groupId: string): Promise<{ message: string | null; channel: string | null }> {
  const { data: st } = await db.from('chat_state').select('first_message, source_channel').eq('group_id', groupId).maybeSingle();
  const channel = st?.source_channel ?? null;
  if (st?.first_message) return { message: st.first_message, channel };
  const { data: m } = await db.from('wa_messages').select('body').eq('group_id', groupId).eq('is_from_me', false).not('body', 'is', null).order('sent_at', { ascending: true }).limit(1).maybeSingle();
  return { message: m?.body ?? null, channel };
}

export interface MetaAdsProduct { id: string; name: string; sku: string | null; price_idr: number; margin_pct: number | null }

/** The live Product Price Catalog of Meta Ads Engine, or null when it is off or could not be read. */
export async function fetchMetaAdsCatalog(): Promise<MetaAdsProduct[] | null> {
  if (!secret()) return null;
  try {
    const res = await fetch(META_ADS_WEBHOOK_URL, { headers: { Authorization: `Bearer ${secret()}` }, cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) { console.error(`meta ads catalog failed: HTTP ${res.status}`); return null; }
    return ((await res.json())?.products ?? []) as MetaAdsProduct[];
  } catch (e) { console.error('meta ads catalog failed', e); return null; }
}
