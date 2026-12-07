import { loadStorePerformance } from '@/lib/integrations/store-performance';
import { storeKeyOf, storeLabel } from '@/lib/integrations/performance';
import { loadStoreResolver, type StoreResolution } from './store-resolver';

const norm = (v: string) => String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, '');

/**
 * The client and WhatsApp group of ONE store as an app names it ({source, store, workspace}): the same inputs and the same resolver as the weekly
 * report (client hint from the store's team in the performance feed, then loadStoreResolver). Used by the monthly report endpoint.
 */
export async function resolveAppStore(workspaceId: string, id: { source: 'dashboard' | 'reline'; store: string; workspace: string }): Promise<StoreResolution & { label: string }> {
  const label = storeLabel(id);
  const year = new Date(Date.now() + 7 * 3600000).getUTCFullYear();
  const [perf, resolve] = await Promise.all([
    loadStorePerformance({ from: `${year - 1}-12-01`, to: `${year}-12-31` }, { userId: null, role: 'founder' }),
    loadStoreResolver(workspaceId),
  ]);
  let hint = perf.teams[storeKeyOf(id)]?.client || '';
  if (!hint) { const row = perf.rows.find((r) => norm(storeLabel(r)) === norm(label)); if (row) hint = perf.teams[storeKeyOf(row)]?.client || ''; }
  return { ...resolve(label, hint), label };
}
