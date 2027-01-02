/** What Digital Ads hears about a client's leads and sales. Pure, tested. */

/** The ad tag in a first message: "Halo kak [REF-A1]" gives "REF-A1". */
export function adRefIn(message: string | null | undefined): string | null {
  const m = /\[\s*(REF-[A-Z0-9_-]{1,40})\s*\]/i.exec(String(message ?? ''));
  return m ? m[1].toUpperCase() : null;
}

/** The lead itself (and its first sale) is one row there; a repeat order gets its own. */
export const leadRef = (groupId: string) => `chat-${groupId}`;

export interface AdsState {
  ref: string; groupId: string; name: string | null; firstMessage: string | null; firstAt: string;
  /** marked "not a lead" in the chat */ ignored: boolean;
  /** the sale with this ref that was not cancelled */ sale: { amount: number; product: string | null; sold_at: string } | null;
}

/**
 * Sending the same ref again replaces what was there, so this always describes how things are now. The customer's phone number is not sent: Digital Ads
 * does not need it to count. A row without a sale carries no product, because Digital Ads would fill in the price of that product.
 */
export function adsBody(s: AdsState) {
  const first = new Date(s.firstAt).toISOString();
  const isLead = s.ref === leadRef(s.groupId);
  const status = s.sale ? 'closed' as const : isLead && !s.ignored ? 'lead' as const : 'lost' as const;
  const at = s.sale ? new Date(s.sale.sold_at).toISOString() : first;
  return {
    external_ref: s.ref, status, stage: status === 'closed' ? 'Deal' : status === 'lead' ? 'Lead' : 'Lost',
    reached: { ...(isLead && !(s.ignored && !s.sale) ? { Lead: first } : {}), ...(s.sale ? { Deal: at } : {}) },
    customer_name: s.name || undefined, product_name: s.sale?.product || undefined, quantity: 1, amount_idr: s.sale?.amount ?? 0,
    ad_ref: adRefIn(s.firstMessage) || undefined, closed_at: at,
  };
}

/** "1.500.000", "Rp 1.500.000", 1500000. Null when it is not a clear whole amount in Rupiah. */
export function saleAmount(raw: unknown): number | null {
  const t = String(raw ?? '').replace(/^\s*rp\.?\s*/i, '').trim();
  if (!/^(\d{1,11}|\d{1,3}([.,]\d{3})+)$/.test(t)) return null;
  const n = Number(t.replace(/[.,]/g, ''));
  return n > 0 && n <= 10_000_000_000 ? n : null;
}
