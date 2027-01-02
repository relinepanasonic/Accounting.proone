import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const rows: Record<string, any> = {};
const reads: string[] = [];
vi.mock('@/lib/api/supabase-admin', () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      reads.push(table);
      const list = () => (Array.isArray(rows[table]) ? rows[table] : rows[table] ? [rows[table]] : []);
      const chain: any = {
        maybeSingle: async () => ({ data: list()[0] ?? null, error: null }),
        then: (res: any, rej?: any) => Promise.resolve({ data: list(), error: null }).then(res, rej),
      };
      for (const m of ['select', 'eq', 'neq', 'in', 'not', 'like', 'order', 'limit']) chain[m] = () => chain;
      return chain;
    },
  }),
}));
import { clearCache } from '@/lib/chat/cache';
import { adRefOf, effectiveStage, metaDealBody, metaStatusOf, type SyncDeal } from './meta-ads-rules';
import { fetchMetaAdsCatalog, pushDeal, syncDealToMetaAds, syncInvoiceToMetaAds } from './meta-ads-sync';

const DEAL: SyncDeal = { id: 'd1', stage: 'Deal', title: 'Lead dari chat', value: 4000000, lead_name: 'Budi', salesman_name: 'Rani', created_at: '2026-12-01T00:00:00Z', stage_changed_at: '2026-12-20T00:00:00Z', invoice_id: 'i1', invoice_requested_at: '2026-12-08T00:00:00Z', invoice_generated_at: '2026-12-09T00:00:00Z', paid_at: '2026-12-20T00:00:00Z', acc_approved_at: null };
const PAID = { total_amount: 4440000, status: 'paid' };
const ok = () => new Response(JSON.stringify({ ok: true }), { status: 200 });
const fetchMock = vi.fn();

beforeEach(() => {
  for (const k of Object.keys(rows)) delete rows[k];
  reads.length = 0;
  clearCache();
  fetchMock.mockReset(); fetchMock.mockImplementation(async () => ok());
  vi.stubGlobal('fetch', fetchMock);
  vi.stubEnv('META_ADS_WEBHOOK_SECRET', 'test-secret');
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  rows.crm_deals = { ...DEAL, workspace_id: 'w1', client_id: 'c1' };
  rows.wa_devices = [{ id: 'dev1', workspace_id: 'w1' }];          // Fefe's number: our own company is w1
  rows.clients = { name: 'Toko Budi', phone: '+628123456789' };
  rows.chat_state = { group_id: 'g1', first_message: 'Halo kak [REF-A1] mau tanya', source_channel: 'meta_ads' };
  rows.wa_groups = { id: 'g1', wa_id: '628123456789' };
  rows.invoices = PAID;
  rows.invoice_requests = [{ items: [{ name: 'Paket Sultan', quantity: 3 }] }];
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe('rules', () => {
  it('reports every pipeline stage, but not archived junk', () => {
    expect(['Lead', 'Contacted', 'Qualified', 'Meeting Done', 'Cold Case'].map(metaStatusOf)).toEqual(['lead', 'lead', 'lead', 'lead', 'lead']);
    expect(['Negotiation', 'Invoice Requested', 'Invoice', 'Deal', 'Finished', 'Lost'].map(metaStatusOf)).toEqual(['quoted', 'quoted', 'quoted', 'closed', 'closed', 'lost']);
    expect(['Archived', undefined].map(metaStatusOf)).toEqual([null, null]);
  });
  it('a deleted or cancelled invoice is no longer a success', () => {
    expect(effectiveStage({ ...DEAL, invoice_id: null }, null)).toBe('Negotiation');
    expect(effectiveStage({ ...DEAL, stage: 'Invoice' }, { total_amount: 1, status: 'Cancelled' })).toBe('Negotiation');
    const b = metaDealBody({ deal: { ...DEAL, invoice_id: null }, waId: '628', invoice: null })!;
    expect(b.status).toBe('quoted');
    expect(Object.keys(b.reached).sort()).toEqual(['Invoice Requested', 'Lead', 'Negotiation']);
  });
  it('a payment taken back is an unpaid invoice again, unless Accounting approved the deal', () => {
    expect(effectiveStage(DEAL, { total_amount: 1, status: 'sent' })).toBe('Invoice');
    expect(effectiveStage({ ...DEAL, acc_approved_at: '2026-12-10T00:00:00Z' }, { total_amount: 1, status: 'sent' })).toBe('Deal');
    expect(effectiveStage(DEAL, { total_amount: 1, status: 'reconciled' })).toBe('Deal');
  });
  it('a deal that never had an invoice keeps its stage', () => {
    expect(effectiveStage({ ...DEAL, invoice_id: null, invoice_generated_at: null }, null)).toBe('Deal');
  });
  it('a lost lead keeps no new stage, only what is known', () => {
    const b = metaDealBody({ deal: { ...DEAL, stage: 'Lost', invoice_id: null, invoice_generated_at: null, invoice_requested_at: null, paid_at: null }, waId: '628' })!;
    expect(b).toMatchObject({ status: 'lost', stage: 'Lost', reached: { Lead: '2026-12-01T00:00:00.000Z' } });
  });
  it('finds the ad tag in a message', () => {
    expect(adRefOf('Halo [ref-a1_x] kak')).toBe('REF-A1_X');
    expect(adRefOf('Halo REF-A1')).toBeNull();
    expect(adRefOf(null)).toBeNull();
  });
  it('keeps the first winning day when the money comes after the approval', () => {
    const b = metaDealBody({ deal: { ...DEAL, acc_approved_at: '2026-12-10T00:00:00Z' }, waId: '628', invoice: PAID });
    expect(b!.reached.Deal).toBe('2026-12-10T00:00:00.000Z');
    expect(b!.closed_at).toBe('2026-12-10T00:00:00.000Z');
  });
  it('several products are one sale', () => {
    expect(metaDealBody({ deal: DEAL, waId: '628', invoice: PAID, items: [{ name: 'A', quantity: 2 }, { name: 'B', quantity: 5 }] })).toMatchObject({ product_name: 'A + B', quantity: 1, amount_idr: 4440000 });
  });
});

describe('pushDeal', () => {
  it('sends the deal with its invoice total, product, phone and ad tag', async () => {
    expect(await pushDeal('d1')).toBe(true);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://digitalads.profesoronline.id/api/meta/wa-sales/webhook');
    expect(init.headers.Authorization).toBe('Bearer test-secret');
    expect(JSON.parse(init.body)).toMatchObject({ external_ref: 'erp-deal-d1', status: 'closed', stage: 'Deal', lead_channel: 'meta_ads', reached: { Lead: '2026-12-01T00:00:00.000Z', Invoice: '2026-12-09T00:00:00.000Z', Deal: '2026-12-20T00:00:00.000Z' }, customer_name: 'Toko Budi', customer_phone: '628123456789', product_name: 'Paket Sultan', quantity: 3, amount_idr: 4440000, ad_ref: 'REF-A1' });
  });
  it('does not send Instagram leads, deals without a chat, or stages that are not reported', async () => {
    rows.wa_groups = { id: 'g1', wa_id: 'ig:123' };
    expect(await pushDeal('d1')).toBe(false);
    delete rows.chat_state; delete rows.wa_groups;
    expect(await pushDeal('d1')).toBe(false);
    rows.crm_deals.stage = 'Archived';
    expect(await pushDeal('d1')).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('sends only our own company\'s deals, never those of a client or another company', async () => {
    rows.crm_deals.workspace_id = 'client-ws';
    expect(await pushDeal('d1')).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(console.error).not.toHaveBeenCalled();
  });
  it('sends nothing, and says so in the log, when our own company is not found', async () => {
    rows.wa_devices = [];
    expect(await pushDeal('d1')).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalled();
  });
  it('tries twice, logs, and never throws', async () => {
    fetchMock.mockRejectedValue(new Error('down'));
    expect(await pushDeal('d1')).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(console.error).toHaveBeenCalled();
  });
  it('a second try that works is a success', async () => {
    fetchMock.mockRejectedValueOnce(new Error('down'));
    expect(await pushDeal('d1')).toBe(true);
  });
});

describe('without the secret', () => {
  it('does nothing at all, silently', async () => {
    vi.stubEnv('META_ADS_WEBHOOK_SECRET', '');
    syncDealToMetaAds('d1'); syncInvoiceToMetaAds('i1');
    expect(await pushDeal('d1')).toBe(false);
    expect(await fetchMetaAdsCatalog()).toBeNull();
    expect(reads).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(console.error).not.toHaveBeenCalled();
  });
});

describe('syncDealToMetaAds', () => {
  it('returns at once and sends in the background', async () => {
    expect(syncDealToMetaAds('d1')).toBeUndefined();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  });
  it('an invoice sends its deal', async () => {
    syncInvoiceToMetaAds('i1');
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  });
});

describe('the catalog', () => {
  it('returns the products, or null when it fails', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, products: [{ id: 'p', name: 'X' }] })));
    expect(await fetchMetaAdsCatalog()).toHaveLength(1);
    fetchMock.mockResolvedValueOnce(new Response('no', { status: 401 }));
    expect(await fetchMetaAdsCatalog()).toBeNull();
  });
});
