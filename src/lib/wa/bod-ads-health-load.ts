import { createAdminClient } from '@/lib/api/supabase-admin';
import { adsHealth, type AdsHealth } from './bod-ads-health';

/** Reads the Input Log of the last 16 days and who handles each store, for the "is the advertising doing well" page. */
export async function loadAdsHealth(reportDay: string): Promise<AdsHealth> {
  const db = createAdminClient();
  const from = new Date(Date.parse(`${reportDay}T00:00:00Z`) - 16 * 86400000).toISOString().slice(0, 10);
  const reports: any[] = [];
  for (let i = 0; i < 20000; i += 500) {
    const { data, error } = await db.from('advertiser_reports').select('client_id, report_date, session, store_label, data_inkubasi, data_group, data_mandiri')
      .gte('report_date', from).lte('report_date', reportDay).order('report_date').order('id').range(i, i + 499);
    if (error) throw new Error(error.message);
    reports.push(...(data || []));
    if (!data || data.length < 500) break;
  }
  const [{ data: clients }, { data: asg }, stores, { data: churned }] = await Promise.all([
    db.from('clients').select('id, name'),
    db.from('client_assignments').select('client_id, user_id').eq('job', 'advertising'),
    db.from('client_stores').select('client_id, company, store, advertiser_id').then((r: any) => (r.data || []) as any[]),
    db.from('invoices').select('client_id').eq('client_status', 'churn'),
  ]);
  const ids = Array.from(new Set([...(asg || []).map((a: any) => a.user_id), ...stores.map((s) => s.advertiser_id).filter(Boolean)]));
  const { data: profs } = ids.length ? await db.from('profiles').select('id, full_name').in('id', ids) : { data: [] as any[] };
  const name = new Map<string, string>((clients || []).map((c: any) => [c.id, String(c.name || 'Client')]));
  const person = new Map<string, string>((profs || []).map((p: any) => [p.id, String(p.full_name || 'Advertiser')]));
  const gone = new Set((churned || []).map((i: any) => i.client_id));
  return adsHealth({
    reports, reportDay,
    clientName: (id) => name.get(id) || 'Client',
    // the advertiser set on the store, else the client's
    advertiserOf: (id, label) => {
      const own = stores.find((s) => s.client_id === id && `${s.company} - ${s.store}`.toLowerCase() === label.toLowerCase());
      const uid = own?.advertiser_id || (asg || []).find((a: any) => a.client_id === id)?.user_id;
      return (uid && person.get(uid)) || 'Belum ada';
    },
    skip: (id) => gone.has(id),
  });
}
