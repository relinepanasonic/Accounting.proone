import { createAdminClient } from '@/lib/api/supabase-admin';
import { clientGroupMap, looseGroupByStore, nameKey } from './group-pick';

/**
 * THE one place that says which client and which WhatsApp group a store of Profesor Dashboard / Reline belongs to.
 * The weekly report (client-weekly, the cron, the upload trigger) and the read-only client-groups endpoint both use it.
 *
 * Order (the first that answers wins):
 *  1. a link made by hand for that store (WA Control: wa_store_groups)
 *  2. a store of a client (Optimizing > Clients): its name "Company - Store", or its Reline name (the dealer name Reline sends, e.g. "One Stop - Sunter");
 *     the group of that store, else the group of its client
 *  3. the client the store was matched to by the advertiser assignments (the hint): the group of that client
 *  4. a WhatsApp group that has exactly the store's name
 *  5. a client whose name is inside the store's name (only when all its matches share one group)
 */
export interface StoreResolution {
  clientId: string | null;
  clientName: string;
  groupId: string | null;
  groupName: string | null;
  via: 'manual' | 'store' | 'client' | 'group-name' | 'name' | 'none';
}

const bare = (label: string) => String(label || '').replace(/^\s*(ProOne|Reline|Alpha|Lighting Solution)\s*-\s*/i, '').trim();

export async function loadStoreResolver(workspaceId: string): Promise<(label: string, clientHint?: string) => StoreResolution> {
  const db = createAdminClient();
  const [{ data: clients }, { data: groups }, { data: links }] = await Promise.all([
    db.from('clients').select('id, name, company_name, wa_group_id').eq('workspace_id', workspaceId),
    db.from('wa_groups').select('id, name, is_group').eq('workspace_id', workspaceId),
    db.from('wa_store_groups').select('store_label, group_id').eq('workspace_id', workspaceId),
  ]);
  // reline_name / wa_group_id come from 20261116 / 20261201 migrations: without them the stores still work by their names
  let stores: any[] = [];
  for (const cols of ['client_id, company, store, wa_group_id, reline_name', 'client_id, company, store, wa_group_id', 'client_id, company, store']) {
    const r: any = await db.from('client_stores').select(cols).limit(20000);
    if (!r.error) { stores = r.data || []; break; }
  }
  const clientList: any[] = clients || [];
  const byId = new Map<string, any>(clientList.map((c) => [c.id as string, c]));
  const groupName = new Map<string, string>((groups || []).map((g: any) => [g.id as string, (g.name as string) || '']));
  const groupByName = new Map<string, string>();
  for (const g of groups || []) { const k = nameKey((g as any).name || ''); if (k && (g as any).is_group) groupByName.set(k, groupByName.has(k) ? '' : (g as any).id); }
  const manual = new Map<string, string>((links || []).map((l: any) => [nameKey(l.store_label), l.group_id as string]));
  const byClientName = clientGroupMap(clientList.filter((c) => c.wa_group_id));
  const idByName = new Map<string, string>();
  for (const c of clientList) for (const k of [nameKey(c.name || ''), nameKey(c.company_name || '')]) if (k && !idByName.has(k)) idByName.set(k, c.id);

  const storeKeys = new Map<string, any>();
  for (const s of stores) {
    if (!byId.has(s.client_id)) continue; // another company's client
    const ks = [nameKey(`${s.company} - ${s.store}`)];
    if (s.reline_name) ks.push(nameKey(/^(ProOne|Reline|Alpha|Lighting Solution)\s*-/i.test(s.reline_name) ? s.reline_name : `${s.company} - ${s.reline_name}`));
    for (const k of ks) if (k && !storeKeys.has(k)) storeKeys.set(k, s);
  }

  const out = (clientId: string | null, clientName: string, groupId: string | null, via: StoreResolution['via']): StoreResolution => ({
    clientId, clientName, groupId, groupName: groupId ? groupName.get(groupId) || null : null, via,
  });

  return (label: string, clientHint = '') => {
    const lk = nameKey(label);
    const s = storeKeys.get(lk);
    const c = s ? byId.get(s.client_id) : undefined;
    const hintClientId = clientHint ? idByName.get(nameKey(clientHint)) || null : null;

    const hand = manual.get(lk);
    if (hand) return out(c?.id || hintClientId, c?.name || clientHint, hand, 'manual');
    if (s && c) {
      const g = s.wa_group_id || c.wa_group_id || null;
      return out(c.id, c.name, g, 'store');
    }
    if (clientHint) {
      const g = byClientName.get(nameKey(clientHint)) || null;
      return out(hintClientId, clientHint, g, g ? 'client' : 'none');
    }
    const gid = groupByName.get(nameKey(bare(label)));
    if (gid) return out(null, '', gid, 'group-name');
    const loose = looseGroupByStore(label, byClientName);
    if (loose) return out(null, '', loose, 'name');
    return out(null, '', null, 'none');
  };
}
