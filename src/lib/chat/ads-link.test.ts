import { beforeEach, describe, expect, it, vi } from 'vitest';
import { adRefIn, adsBody, leadRef, saleAmount, type AdsState } from './ads-link-rules';

const G = '22222222-2222-4222-8222-000000000001';
const base: AdsState = { ref: leadRef(G), groupId: G, name: 'Ani', firstMessage: 'Halo Kopi [ref-a1] #KOPI1234', firstAt: '2027-01-02T03:00:00Z', ignored: false, sale: null };
const sale = { amount: 150000, product: 'Kopi Gayo', sold_at: '2027-01-03T03:00:00Z' };

describe('what Digital Ads hears', () => {
  it('a lead, with the ad it came from and without the phone number', () => {
    const b = adsBody(base);
    expect(b).toMatchObject({ external_ref: `chat-${G}`, status: 'lead', stage: 'Lead', amount_idr: 0, ad_ref: 'REF-A1', reached: { Lead: '2027-01-02T03:00:00.000Z' } });
    expect(JSON.stringify(b)).not.toMatch(/phone/);
  });
  it('a sale counts as paid, on the day it was sold', () => { expect(adsBody({ ...base, sale })).toMatchObject({ external_ref: `chat-${G}`, status: 'closed', stage: 'Deal', amount_idr: 150000, product_name: 'Kopi Gayo', closed_at: '2027-01-03T03:00:00.000Z', reached: { Deal: '2027-01-03T03:00:00.000Z' } }); });
  it('a cancelled first sale is a lead again, and names no product', () => { const b = adsBody(base); expect(b.status).toBe('lead'); expect(b.product_name).toBeUndefined(); expect(b.reached).not.toHaveProperty('Deal'); });
  it('a repeat order is its own sale, and is lost when cancelled', () => {
    expect(adsBody({ ...base, ref: 'sale-x', sale })).toMatchObject({ external_ref: 'sale-x', status: 'closed' });
    expect(adsBody({ ...base, ref: 'sale-x', sale }).reached).not.toHaveProperty('Lead');
    expect(adsBody({ ...base, ref: 'sale-x' })).toMatchObject({ status: 'lost', amount_idr: 0, reached: {} });
  });
  it('not a lead is lost, but a sale always counts', () => { expect(adsBody({ ...base, ignored: true })).toMatchObject({ status: 'lost', reached: {} }); expect(adsBody({ ...base, ignored: true, sale }).status).toBe('closed'); });
  it('ad tag', () => { expect(adRefIn('hai [REF-B_2]')).toBe('REF-B_2'); expect(adRefIn('REF-B2')).toBeNull(); expect(adRefIn(null)).toBeNull(); });
  it('amounts', () => {
    for (const [a, b] of [['150.000', 150000], ['Rp 1.500.000', 1500000], [25000, 25000], ['1,250,000', 1250000]] as const) expect(saleAmount(a)).toBe(b);
    for (const a of ['', '0', '-5', '1.5', '15rb', '1.50.000', '99999999999', null, {}]) expect(saleAmount(a)).toBeNull();
  });
});

// ---------------------------------------------------------------- sending, with a small in-memory database
const A = '11111111-1111-4111-8111-aaaaaaaaaaaa'; const B = '11111111-1111-4111-8111-bbbbbbbbbbbb';
let T: Record<string, any[]>; const rpc = vi.fn(); const fetchMock = vi.fn();
function query(table: string) {
  const tests: Array<(r: any) => boolean> = []; let patch: any = null;
  const run = () => { const rows = T[table].filter((r) => tests.every((t) => t(r))); if (patch) rows.forEach((r) => Object.assign(r, patch)); return { data: rows.map((r) => ({ ...r })), error: null }; };
  const q: any = { select: () => q, order: () => q, limit: () => q, update: (p: any) => { patch = p; return q; }, eq: (k: string, v: any) => { tests.push((r) => r[k] === v); return q; }, neq: (k: string, v: any) => { tests.push((r) => r[k] !== v); return q; },
    lt: (k: string, v: any) => { tests.push((r) => r[k] < v); return q; }, is: (k: string) => { tests.push((r) => r[k] == null); return q; }, maybeSingle: async () => ({ data: run().data[0] ?? null, error: null }), then: (ok: any, no: any) => Promise.resolve(run()).then(ok, no) };
  return q;
}
vi.mock('@/lib/api/supabase-admin', () => ({ createAdminClient: () => ({ from: query, rpc: (...a: any[]) => rpc(...a) }) }));
import { connectAds, flushAds, reportLead } from './ads-link';
const row = (ws: string, g: string, more = {}) => ({ ref: leadRef(g), workspace_id: ws, group_id: g, version: 1, tries: 0, waiting: true, last_error: null, ...more });
const G2 = G.replace(/1$/, '2'); const G3 = G.replace(/1$/, '3');

beforeEach(() => {
  T = {
    chat_clients: [{ workspace_id: A, name: 'Kopi', ads_connected_at: '2027-01-01T00:00:00Z', ads_client_id: 'ads-a' }, { workspace_id: B, name: 'Baju', ads_connected_at: null, ads_client_id: null }],
    wa_groups: [{ id: G, workspace_id: A, name: 'Ani', created_at: '2027-01-02T00:00:00Z' }, { id: G2, workspace_id: A, name: '628123', created_at: '2027-01-02T00:00:00Z' }, { id: G3, workspace_id: B, name: 'Cici', created_at: '2027-01-02T00:00:00Z' }],
    chat_state: [{ group_id: G, workspace_id: A, first_message: 'hai', first_message_at: '2027-01-02T00:00:00Z' }, { group_id: G2, workspace_id: A, first_message: 'hai', first_message_at: '2026-12-01T00:00:00Z' }],
    chat_sales: [], chat_ads_queue: [],
  };
  rpc.mockReset(); rpc.mockImplementation(async (fn: string, p: any) => ({ data: fn === 'chat_client_ads_key' ? `KEY-${p.p_ws === A ? 'A' : 'B'}` : null, error: null }));
  fetchMock.mockReset(); fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ workspace: { id: 'ads-b', name: 'Baju Ads' } }) }); vi.stubGlobal('fetch', fetchMock);
});
const sentWith = (i: number) => ({ key: fetchMock.mock.calls[i][1].headers.Authorization, body: JSON.parse(fetchMock.mock.calls[i][1].body) });

describe('sending', () => {
  it('each client reports with its own key, and only its own chats', async () => {
    T.chat_ads_queue = [row(A, G), row(B, G3)];
    expect(await flushAds()).toEqual({ sent: 2, failed: 0 });
    expect(sentWith(0)).toMatchObject({ key: 'Bearer KEY-A', body: { customer_name: 'Ani' } }); expect(sentWith(1)).toMatchObject({ key: 'Bearer KEY-B', body: { customer_name: 'Cici' } });
    expect(T.chat_ads_queue.every((r) => !r.waiting && r.sent_at)).toBe(true);
  });
  it('a chat of another company is never sent', async () => { T.chat_ads_queue = [row(A, G3)]; expect((await flushAds(A)).failed).toBe(1); expect(fetchMock).not.toHaveBeenCalled(); });
  it('down: it stays waiting, the rest is not tried, and another client still goes out', async () => {
    fetchMock.mockImplementation(async (_: string, o: any) => (o.headers.Authorization === 'Bearer KEY-A' ? { ok: false, status: 503 } : { ok: true, status: 200 }));
    T.chat_ads_queue = [row(A, G), row(A, G2), row(B, G3)];
    expect(await flushAds()).toEqual({ sent: 1, failed: 1 });
    expect(T.chat_ads_queue[0]).toMatchObject({ waiting: true, tries: 1, last_error: 'HTTP 503' }); expect(T.chat_ads_queue[1]).toMatchObject({ waiting: true, tries: 0, last_error: null });
  });
  it('a change while sending is not lost', async () => {
    T.chat_ads_queue = [row(A, G)]; fetchMock.mockImplementation(async () => { T.chat_ads_queue[0].version = 2; return { ok: true, status: 200 }; });
    await flushAds(A); expect(T.chat_ads_queue[0].waiting).toBe(true);
  });
  it('a phone number used as a name is not sent', async () => { T.chat_ads_queue = [row(A, G2)]; await flushAds(A); expect(sentWith(0).body.customer_name).toBeUndefined(); });
});
describe('leads and connecting', () => {
  const marks = () => rpc.mock.calls.filter((c) => c[0] === 'chat_ads_mark').length;
  it('reports a new lead; not an older chat, and nothing without a connection', async () => { await reportLead(A, G); expect(marks()).toBe(1); await reportLead(A, G2); await reportLead(B, G3); expect(marks()).toBe(1); });
  it('shows whose key it is first, and saves only after that client is confirmed', async () => {
    const key = 'k'.repeat(40); const saved = () => rpc.mock.calls.filter((c) => c[0] === 'chat_client_set_ads').length;
    expect(await connectAds(B, { key })).toEqual({ ok: true, found: { id: 'ads-b', name: 'Baju Ads' }, connected: false });
    await connectAds(B, { key, confirmId: 'other' }); expect(saved()).toBe(0);
    expect(await connectAds(B, { key, confirmId: 'ads-b' })).toMatchObject({ connected: true }); expect(saved()).toBe(1);
  });
  it('refuses a client that is already connected to another, and an unknown key', async () => {
    fetchMock.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ workspace: { id: 'ads-a', name: 'Kopi Ads' } }) });
    expect(await connectAds(B, { key: 'k'.repeat(40) })).toMatchObject({ ok: false, status: 409 });
    fetchMock.mockResolvedValueOnce({ ok: false, status: 401 }); expect(await connectAds(B, { key: 'k'.repeat(40) })).toMatchObject({ ok: false, status: 400 });
  });
});
