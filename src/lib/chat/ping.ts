import { randomBytes } from 'crypto';
import { createAdminClient } from '@/lib/api/supabase-admin';
import { sendWhatsApp } from '@/lib/wa/send';
import { pingStep, pingText, type PingSeen, type PingState } from './ping-rules';

/** The clock: sends the test message from Oli to Fefe and judges whether it arrived. The alert itself is the health watch's job. Never throws. */
export async function runPingTest(now = new Date()): Promise<number> {
  try {
    const token = process.env.FONNTE_TOKEN;                                    // Oli sends
    if (!token) return 0;
    const db = createAdminClient();
    const { data: cfgs } = await db.from('wa_bot_config').select('workspace_id, ping_state, ping_seen').eq('is_client', false).limit(20);
    let sent = 0;
    for (const c of (cfgs || []) as Array<{ workspace_id: string; ping_state: PingState | null; ping_seen: PingSeen | null }>) {
      const s: PingState = { ...(c.ping_state || {}) };
      const step = pingStep(now, s, c.ping_seen);
      if (step.do === 'nothing') continue;
      let next: PingState = s;
      if (step.do === 'pass') next = { slot: s.slot, code: s.code, tries: 0, failed: false };
      else if (step.do === 'fail') next = { ...s, tries: 0, failed: true };
      else {
        const { data: devs } = await db.from('wa_devices').select('phone').eq('workspace_id', c.workspace_id).eq('role', 'sales').eq('active', true);
        const fefe = ((devs || []) as Array<{ phone: string }>).map((d) => d.phone).find((p) => /^\d{8,15}$/.test(p));
        if (!fefe) continue;
        const code = step.do === 'retry' && s.code ? s.code : randomBytes(4).toString('hex');
        // saved BEFORE sending: the webhook can receive the message before the send call returns
        next = { slot: step.do === 'new' ? new Date(now.getTime() + 7 * 3600000).toISOString().slice(0, 13) : s.slot, code, sentAt: now.toISOString(), tries: step.do === 'retry' ? 2 : 1, failed: !!s.failed, sendError: s.sendError ?? null };
        await db.from('wa_bot_config').update({ ping_state: next }).eq('workspace_id', c.workspace_id);
        const r = await sendWhatsApp([fefe], pingText(code), { token });
        // a test that never left Oli says nothing about Fefe: do not count it
        if (r.ok) { next = { ...next, sendError: null }; sent++; }
        else next = { ...next, tries: 0, sendError: r.detail };
      }
      await db.from('wa_bot_config').update({ ping_state: next }).eq('workspace_id', c.workspace_id);
    }
    return sent;
  } catch (e) { console.error('ping test failed', e); return 0; }
}

/** The webhook: the test message arrived on Fefe's number. */
export async function recordPingSeen(workspaceId: string, code: string): Promise<void> {
  const { error } = await createAdminClient().from('wa_bot_config').update({ ping_seen: { code, at: new Date().toISOString() } }).eq('workspace_id', workspaceId);
  if (error) throw error;
}
