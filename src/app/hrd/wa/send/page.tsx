import React from 'react';
import { createAdminClient } from '@/lib/api/supabase-admin';
import { waFounderAccess } from '@/lib/wa/queries';
import { loadPickableReports } from '@/lib/wa/oli-send-run';
import { SendFromOliPanel } from '@/components/wa/SendFromOliPanel';

export const dynamic = 'force-dynamic';
export const maxDuration = 120; // each report is drawn and uploaded while the page waits

/** HRD > WA Control > Send from Oli: a message and weekly client reports to one person, with a preview to a team number first. */
export default async function WaSendPage() {
  const ctx = await waFounderAccess();
  if (!ctx) {
    return (
      <div className="mx-auto max-w-xl p-12 text-center">
        <p className="text-sm text-zinc-300">This page is for the founder and superadmin only.</p>
      </div>
    );
  }
  const db = createAdminClient();
  const [reports, { data: recipients }, { data: extras }] = await Promise.all([
    loadPickableReports(ctx.activeWorkspaceId),
    db.from('wa_recipients').select('phone, name').eq('workspace_id', ctx.activeWorkspaceId).eq('active', true).order('created_at'),
    db.from('wa_store_extra_phones').select('id, store_label, phone, name').eq('workspace_id', ctx.activeWorkspaceId).eq('active', true).order('store_label'),
  ]);
  return <SendFromOliPanel reports={reports} previews={(recipients || []) as Array<{ phone: string; name: string | null }>} extras={(extras || []) as any} tokenSet={!!process.env.FONNTE_TOKEN} />;
}
