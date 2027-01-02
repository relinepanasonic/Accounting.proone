import { createAdminClient } from '@/lib/api/supabase-admin';
import { sendWhatsApp } from '@/lib/wa/send';
import { isTeamAccount } from './clients';
import { loginKey, loginMessage, mayLink } from './clients-rules';

/**
 * Sign-in without a password, only for people on the client list: they type their email or WhatsApp number, and Oli sends a link that works once to the WhatsApp
 * number ON THE LIST (never to what was typed). The form always gives the same answer, so it does not tell a stranger who is a client.
 */
const CHAT_URL = (process.env.CHAT_BASE_URL || 'https://chat.profesoronline.id').replace(/\/$/, '');
type Row = { id: string; user_id: string; name: string; email: string; phone: string; active: boolean; last_link_at: string | null; links_day: string | null; links_count: number; chat_clients: { name: string; status: string } | Array<{ name: string; status: string }> };

export type LinkResult = 'sent' | 'not-listed' | 'paused' | 'too-soon' | 'team' | 'failed';

async function sendLink(u: Row, now: Date): Promise<LinkResult> {
  const c = Array.isArray(u.chat_clients) ? u.chat_clients[0] : u.chat_clients;
  if (!u.active || c?.status !== 'active') return 'paused';
  if (!mayLink(u, now)) return 'too-soon';
  const db = createAdminClient();
  // a link opens the whole account, so an address that has since become a team account gets none
  if (await isTeamAccount(u.email, u.user_id)) return 'team';
  const today = now.toISOString().slice(0, 10);
  // claimed before sending, and only if nobody else did it meanwhile: two quick presses send one link
  let claim = db.from('chat_client_users').update({ last_link_at: now.toISOString(), links_day: today, links_count: u.links_day === today ? u.links_count + 1 : 1 }).eq('id', u.id);
  claim = u.last_link_at ? claim.eq('last_link_at', u.last_link_at) : claim.is('last_link_at', null);
  const { data: got } = await claim.select('id');
  if (!got?.length) return 'too-soon';
  const { data, error } = await db.auth.admin.generateLink({ type: 'magiclink', email: u.email });
  const hash = data?.properties?.hashed_token;
  if (error || !hash || data.user?.id !== u.user_id) { console.error('client link not made', error?.message ?? 'account mismatch'); return 'failed'; }
  const r = await sendWhatsApp([u.phone], loginMessage(u.name, c.name, `${CHAT_URL}/masuk/buka#${hash}`));     // from Oli
  if (!r.ok) console.error('client link not sent');
  return r.ok ? 'sent' : 'failed';
}

const COLS = 'id, user_id, name, email, phone, active, last_link_at, links_day, links_count, chat_clients!inner(name, status)';

/** The public form. */
export async function requestLink(raw: unknown, now = new Date()): Promise<LinkResult> {
  const key = loginKey(raw);
  if (!key) return 'not-listed';
  const { data } = await createAdminClient().from('chat_client_users').select(COLS).eq(key.by, key.value).maybeSingle();
  return data ? sendLink(data as unknown as Row, now) : 'not-listed';
}

/** The button on the Clients page: the same link, asked for by our team. */
export async function sendLinkTo(ws: string, userRowId: string, now = new Date()): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const { data } = await createAdminClient().from('chat_client_users').select(COLS).eq('id', userRowId).eq('workspace_id', ws).maybeSingle();
  if (!data) return { ok: false, status: 404, error: 'Person not found.' };
  const r = await sendLink(data as unknown as Row, now);
  if (r === 'sent') return { ok: true };
  const why: Record<Exclude<LinkResult, 'sent'>, string> = {
    'not-listed': 'Person not found.', paused: 'This person or client is paused.', 'too-soon': 'A link was sent just now, or ten times today. Wait a minute and try again.',
    team: 'This email now belongs to our own team, so no client link is sent.', failed: 'Oli could not send the link. Check Oli\'s number.',
  };
  return { ok: false, status: r === 'failed' ? 502 : 409, error: why[r] };
}
