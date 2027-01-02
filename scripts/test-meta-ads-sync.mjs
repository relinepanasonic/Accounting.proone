// Checks the connection to Meta Ads Engine: reads the catalog, then sends one TEST deal twice (it must stay one deal).
//   node --env-file=.env.local scripts/test-meta-ads-sync.mjs            a test lead (does not count as a sale or a success)
//   node --env-file=.env.local scripts/test-meta-ads-sync.mjs closed     a test sale of Rp 1,000 (counts in the ROAS until you delete it)
// Needs META_ADS_WEBHOOK_SECRET in .env.local. The secret is never printed.
const URL_ = 'https://digitalads.profesoronline.id/api/meta/wa-sales/webhook';
const secret = (process.env.META_ADS_WEBHOOK_SECRET || '').trim();
const status = process.argv[2] || 'lead';
if (!secret) { console.error('META_ADS_WEBHOOK_SECRET is not set. Add it to .env.local first.'); process.exit(1); }
if (!['lead', 'quoted', 'closed', 'lost'].includes(status)) { console.error('Status must be lead, quoted, closed or lost.'); process.exit(1); }

async function call(method, body) {
  const res = await fetch(URL_, {
    method, headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(15000),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.ok) { console.error(`${method} failed: HTTP ${res.status} ${json.error || ''}`); process.exit(1); }
  return json;
}

const catalog = await call('GET');
console.log(`Catalog OK: ${catalog.products.length} products in "${catalog.workspace.name}".`);

const now = new Date().toISOString();
const stage = { lead: 'Lead', quoted: 'Invoice', closed: 'Deal', lost: 'Lost' }[status];
const deal = {
  external_ref: 'erp-connection-test', status, stage, reached: status === 'lost' ? {} : { [stage]: now }, customer_name: 'TEST (safe to delete)', customer_phone: '628000000000', product_name: 'Connection test',
  quantity: 1, amount_idr: 1000, ad_ref: 'REF-TEST', notes: 'Sent by scripts/test-meta-ads-sync.mjs', closed_at: now,
};
const first = await call('POST', deal);
const second = await call('POST', deal);
if (first.deal.id !== second.deal.id) { console.error('The deal was duplicated: sending it twice made two rows.'); process.exit(1); }
console.log(`Deal OK: "${second.deal.status}", Rp ${second.deal.amount_idr}, sent twice and kept as one (${second.deal.id}).`);
console.log('Look for "TEST (safe to delete)" in Meta Ads Engine > WA Sales, then delete it there.');
