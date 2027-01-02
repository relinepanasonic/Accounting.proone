import { createAdminClient } from '@/lib/api/supabase-admin';
import { memo } from './cache';

/**
 * Which Fonnte key sends into a WhatsApp chat. Our own chats, and a client that shares Fefe's number: our sales key. A client with an own number: ONLY that
 * client's key from the Vault. When their key is missing or the number is not clear, nothing is sent: a client's customer never gets a message from our number by mistake.
 */
export type SendKey = { ok: true; token: string } | { ok: false; detail: string };

const NO_SALES: SendKey = { ok: false, detail: 'The sales number is not connected (FONNTE_TOKEN_SALES is missing on the server).' };
const ours = (): SendKey => (process.env.FONNTE_TOKEN_SALES ? { ok: true, token: process.env.FONNTE_TOKEN_SALES } : NO_SALES);

export async function sendKeyFor(groupId: string): Promise<SendKey> {
  const db = createAdminClient();
  const own = await memo(`sendkey:${groupId}`, 30_000, async () => {
    const { data: g, error } = await db.from('wa_groups').select('workspace_id').eq('id', groupId).maybeSingle();
    if (error || !g) throw new Error(`sendKeyFor: chat ${groupId} not found`);
    const ws = (g as { workspace_id: string }).workspace_id;
    const { data: c, error: cErr } = await db.from('chat_clients').select('number_mode').eq('workspace_id', ws).maybeSingle();
    if (cErr) throw new Error(`sendKeyFor: ${cErr.message}`);
    return (c as { number_mode?: string } | null)?.number_mode === 'own' ? ws : null;
  }).catch((e) => { console.error(e); return undefined; });
  if (own === undefined) return { ok: false, detail: 'The number of this chat could not be checked, so nothing was sent. Try again.' };
  if (own === null) return ours();
  const { data, error } = await db.rpc('chat_client_token', { p_ws: own });
  return !error && typeof data === 'string' && data ? { ok: true, token: data } : { ok: false, detail: 'This client\'s WhatsApp number is not connected yet (its Fonnte key is missing).' };
}
