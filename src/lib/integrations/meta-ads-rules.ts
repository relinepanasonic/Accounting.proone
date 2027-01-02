import { stageIndex } from '@/lib/sales/flow';

/**
 * Meta Ads Engine sync, the pure parts (no database, no network): what a pipeline stage is reported as, when each stage was reached, the [REF-...] tag
 * of an ad, and the body that is sent. Tested.
 */
export type MetaDealStatus = 'lead' | 'quoted' | 'closed' | 'lost';

/** What a pipeline stage is called in Meta Ads Engine, or null when it is not reported (an archived junk lead, an unknown name). */
export function metaStatusOf(stage: string | null | undefined): MetaDealStatus | null {
  const s = String(stage ?? '');
  const i = stageIndex(s);
  if (i < 0) return null;
  if (s === 'Lost') return 'lost';
  if (s === 'Cold Case') return 'lead';
  return i >= stageIndex('Deal') ? 'closed' : i >= stageIndex('Negotiation') ? 'quoted' : 'lead';
}

/** The ad tag in a first message: "Halo kak [REF-A1]" gives "REF-A1". Null when there is none. */
export function adRefOf(message: string | null | undefined): string | null {
  const m = /\[\s*(REF-[A-Z0-9_-]+)\s*\]/i.exec(String(message ?? ''));
  return m ? m[1].toUpperCase() : null;
}

export interface SyncDeal {
  id: string; stage: string; title: string | null; value: number | string | null; lead_name: string | null; salesman_name: string | null;
  created_at: string | null; stage_changed_at: string | null; invoice_id: string | null; invoice_requested_at: string | null; invoice_generated_at: string | null;
  paid_at: string | null; acc_approved_at: string | null;
}
export interface SyncInvoice { total_amount: number | string | null; status: string | null }
export interface SyncItem { name: string; quantity: number }

export interface MetaDealBody {
  external_ref: string; status: MetaDealStatus; stage: string; reached: Record<string, string>; lead_channel?: string;
  customer_name?: string; customer_phone?: string; product_name?: string; quantity: number; amount_idr: number; ad_ref?: string; notes?: string; closed_at: string;
}

const VOID = ['cancelled', 'canceled', 'void'];
const UNPAID = ['draft', 'sent', 'invoiced', 'overdue', 'partial_paid'];
const statusOf = (inv: SyncInvoice | null | undefined) => String(inv?.status ?? '').toLowerCase();

/** The deal had an invoice and it is gone: deleted or cancelled. */
const invoiceGone = (deal: SyncDeal, inv: SyncInvoice | null | undefined) => !!(deal.invoice_id || deal.invoice_generated_at) && (!inv || VOID.includes(statusOf(inv)));

/**
 * The stage the money supports. The card stays where it is in the ERP when its invoice is deleted or its payment is taken back, so here:
 * no invoice any more = Negotiation, a payment taken back = Invoice Sent (unless Accounting approved the deal without payment).
 */
export function effectiveStage(deal: SyncDeal, inv: SyncInvoice | null | undefined): string {
  if (!['Invoice', 'Deal', 'Finished'].includes(deal.stage)) return deal.stage;
  if (invoiceGone(deal, inv)) return 'Negotiation';
  if (deal.stage !== 'Invoice' && deal.paid_at && !deal.acc_approved_at && UNPAID.includes(statusOf(inv))) return 'Invoice';
  return deal.stage;
}

/** The first of "Accounting approved" and "paid", so sending a deal again never moves the sale to another day. */
const wonAt = (deal: SyncDeal) => ([deal.acc_approved_at, deal.paid_at].filter(Boolean) as string[]).sort((a, b) => Date.parse(a) - Date.parse(b))[0];

/** When the deal reached the stages we know a time for. Meta Ads Engine adds these to the earlier ones it already has. */
function reachedOf(deal: SyncDeal, stage: string, inv: SyncInvoice | null | undefined, fallback: string): Record<string, string> {
  const out: Record<string, string> = {};
  const put = (s: string, at: string | null | undefined) => { if (at) out[s] = new Date(at).toISOString(); };
  put('Lead', deal.created_at);
  if (!['Cold Case', 'Lost'].includes(stage)) put(stage, deal.stage_changed_at || fallback);
  put('Invoice Requested', deal.invoice_requested_at);
  if (!invoiceGone(deal, inv)) put('Invoice', deal.invoice_generated_at);
  if (stage === 'Deal' || stage === 'Finished') put('Deal', wonAt(deal));
  return out;
}

/** The body for one deal, or null when its stage is not reported. One product keeps its name and quantity; several are listed together as one sale. */
export function metaDealBody(input: {
  deal: SyncDeal; waId: string; clientName?: string | null; items?: SyncItem[]; invoice?: SyncInvoice | null; firstMessage?: string | null; channel?: string | null;
}, now = new Date()): MetaDealBody | null {
  const { deal, invoice } = input;
  const stage = effectiveStage(deal, invoice);
  const status = metaStatusOf(stage);
  if (!status) return null;
  const fallback = deal.created_at || now.toISOString();
  const items = (input.items || []).filter((i) => i.name);
  const product = items.length ? items.map((i) => i.name).join(' + ') : deal.title;
  const total = invoiceGone(deal, invoice) ? 0 : Number(invoice?.total_amount) || 0;
  return {
    external_ref: `erp-deal-${deal.id}`,
    status,
    stage,
    reached: reachedOf(deal, stage, invoice, fallback),
    lead_channel: input.channel && input.channel !== 'unknown' ? input.channel : undefined,
    customer_name: input.clientName || deal.lead_name || undefined,
    customer_phone: input.waId.replace(/\D/g, '') || undefined,
    product_name: product?.slice(0, 200) || undefined,
    quantity: items.length === 1 ? Math.max(1, Math.round(Number(items[0].quantity) || 1)) : 1,
    amount_idr: Math.max(0, Math.round(total || Number(deal.value) || 0)),
    ad_ref: adRefOf(input.firstMessage) || undefined,
    notes: deal.salesman_name ? `Sales: ${deal.salesman_name}` : undefined,
    closed_at: new Date((status === 'closed' && wonAt(deal)) || deal.stage_changed_at || fallback).toISOString(),
  };
}
