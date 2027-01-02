import { NextResponse } from 'next/server';
import { authorizeErpApi } from '@/lib/api/erp-report';
import { createAdminClient } from '@/lib/api/supabase-admin';
import { loadStorePerformance } from '@/lib/integrations/store-performance';
import { storeKeyOf, storeLabel, workspaceLabel } from '@/lib/integrations/performance';
import { loadStoreResolver } from '@/lib/wa/store-resolver';
import { ERP_ORIGIN } from '@/lib/wa/signed';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const NO_STORE = { 'Cache-Control': 'no-store' };
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: NO_STORE });
const norm = (v: string) => String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, '');

/**
 * GET /api/v1/erp/wa/client-groups?source=reline&workspace=<workspace name>
 * Read-only: for every store of that app and workspace that belongs to a client, the WhatsApp group the weekly report would go to.
 * It resolves a store with the SAME function as client-weekly (loadStoreResolver, with the same client hint), so a row here says "group: null"
 * exactly when client-weekly answers "no_group". Names and links only: no phone numbers, group ids or message content.
 * Header: Authorization: Bearer <ERP_API_KEY>.
 */
export async function GET(request: Request) {
  if (!authorizeErpApi(request)) return new NextResponse(null, { status: 401, headers: NO_STORE });
  const url = new URL(request.url);
  const source = url.searchParams.get('source');
  if (source !== 'reline' && source !== 'dashboard') return reply({ error: 'bad_request', message: 'source must be "reline" or "dashboard".' }, 400);
  const workspace = (url.searchParams.get('workspace') || '').trim();

  try {
    const db = createAdminClient();
    // the same company client-weekly works in: the one with the connected WhatsApp device
    const { data: dev } = await db.from('wa_devices').select('workspace_id').eq('active', true).eq('is_client', false).limit(1).maybeSingle();
    if (!dev) return reply({ error: 'no_device', message: 'No WhatsApp device is connected in the ERP.' }, 503);
    const ws: string = dev.workspace_id;

    const year = new Date(Date.now() + 7 * 3600000).getUTCFullYear();
    const [perf, resolve] = await Promise.all([
      loadStorePerformance({ from: `${year - 1}-12-01`, to: `${year}-12-31` }, { userId: null, role: 'founder' }, { fresh: url.searchParams.get('fresh') === '1' }),
      loadStoreResolver(ws),
    ]);

    const seen = new Set<string>();
    const rows: Array<{ store: string; client: string; group: string | null; erpUrl: string }> = [];
    for (const r of perf.rows) {
      if (r.source !== source) continue;
      // the workspace Reline sends ("Reline", "Reline Project 1.0", "Alpha Project"...): the same company label the report uses (Reline / Alpha / Lighting Solution),
      // so a store whose feed workspace is empty or spelled differently is still found
      if (workspace && norm(workspaceLabel(r.source, r.workspace)) !== norm(workspaceLabel(r.source, workspace)) && norm(r.workspace) !== norm(workspace)) continue;
      const key = storeKeyOf(r);
      if (seen.has(key)) continue;
      seen.add(key);
      const hint = perf.teams[key]?.client || '';
      const found = resolve(storeLabel(r), hint);
      const client = hint || found.clientName;
      if (!client) continue; // a store that is not mapped to a client
      rows.push({ store: r.store, client, group: found.groupName || (found.groupId ? 'Unnamed group' : null), erpUrl: `${ERP_ORIGIN}/optimizing/clients?q=${encodeURIComponent(client)}` });
    }
    rows.sort((a, b) => a.store.localeCompare(b.store));
    return reply({ rows });
  } catch (err: any) {
    console.error('client-groups api failed', err);
    return reply({ error: 'server_error', message: 'Could not read the client groups.' }, 500);
  }
}
