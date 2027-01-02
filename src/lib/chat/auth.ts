import { createAdminClient } from '@/lib/api/supabase-admin';
import { createHash } from 'crypto';
import { isFounderEmail } from '@/lib/auth/founders';
import { forget, memo } from './cache';
import { CLIENT_MANAGERS } from './clients-rules';

/**
 * Who may use the chat dashboard API. The dashboard is a separate app: it signs people in with the same ERP login (shared cookie) and
 * forwards the person's own access token here as "Authorization: Bearer <token>". We check the token with Supabase and the person's role in
 * the company that owns the sales number. No shared master key: every call is a named person, and a sent message records who sent it.
 */
export const CHAT_ROLES = ['founder', 'superadmin', 'admin', 'sales'] as const;

/**
 * `role` is "client" for everyone who works inside a client's company: the client's own people, and our team while they have a client open (`staff`).
 * A client role reaches only the routes that say so (see http.ts), whatever the person may do at our own company.
 */
export interface ChatUser { userId: string; name: string; email: string; role: string; workspaceId: string; staff?: boolean; client?: { id: string; name: string } }
export const CLIENT_HEADER = 'x-chat-client';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const USER_TTL_MS = 60_000;

/**
 * The person behind the Bearer token, or null. The answer is kept for a minute per token (never the token itself: only its hash), so the
 * inbox polling every few seconds does not ask Supabase who this is every time. A refused token is never kept.
 */
export async function chatUser(request: Request): Promise<ChatUser | null> {
  const token = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
  if (!token || token.split('.').length !== 3) return null;
  const asked = (request.headers.get(CLIENT_HEADER) || '').trim().toLowerCase();
  const openClient = UUID.test(asked) ? asked : null;
  const key = `user:${createHash('sha256').update(token).digest('hex')}:${openClient ?? ''}`;
  const user = await memo(key, USER_TTL_MS, () => lookupUser(token, openClient));
  if (!user) forget(key);
  return user;
}

/** Our own company: the one that owns Fefe's number (kept for a minute). Client companies have sales numbers too, and are never this one. */
export const salesWorkspaceId = () => memo('sales-ws', 60_000, async () => {
  const { data: dev } = await createAdminClient().from('wa_devices').select('workspace_id').eq('role', 'sales').eq('active', true).eq('is_client', false).limit(1).maybeSingle();
  return (dev?.workspace_id as string | undefined) ?? null;
});

async function lookupUser(token: string, openClient: string | null): Promise<ChatUser | null> {
  const db = createAdminClient();
  const { data: auth, error } = await db.auth.getUser(token);
  const user = auth?.user;
  if (error || !user) return null;

  const workspaceId = await salesWorkspaceId();
  if (!workspaceId) return null;

  let role = '';
  if (isFounderEmail(user.email)) role = 'founder';
  else {
    const { data: byUser } = await db.from('workspace_members').select('role').eq('workspace_id', workspaceId).eq('user_id', user.id).maybeSingle();
    let row = byUser;
    if (!row && user.email) ({ data: row } = await db.from('workspace_members').select('role').eq('workspace_id', workspaceId).ilike('email', user.email.trim().replace(/[\\%_]/g, (x) => `\\${x}`)).maybeSingle());
    role = String(row?.role || '');
  }
  if (!(CHAT_ROLES as readonly string[]).includes(role)) {
    // a person in the sales team may use the chat dashboard as a salesperson, whatever their ERP role is (an advertiser who also sells)
    const { data: cfg } = await db.from('wa_bot_config').select('sales_team').eq('workspace_id', workspaceId).maybeSingle();
    const team = Array.isArray((cfg as any)?.sales_team) ? ((cfg as any).sales_team as Array<{ id?: string }>) : [];
    if (!team.some((p) => p?.id === user.id)) return clientPerson(db, user);
    role = 'sales';
  }
  const name = String(user.user_metadata?.full_name || user.user_metadata?.name || (user.email || '').split('@')[0] || 'Team');
  if (openClient && (CLIENT_MANAGERS as readonly string[]).includes(role)) {
    const { data: c } = await db.from('chat_clients').select('workspace_id, name').eq('workspace_id', openClient).maybeSingle();
    if (!c) return null;
    return { userId: user.id, name, email: user.email || '', role: 'client', workspaceId: openClient, staff: true, client: { id: openClient, name: String((c as any).name) } };
  }
  return { userId: user.id, name, email: user.email || '', role, workspaceId };
}

/** Someone from the client list (found by account id, never by an address anyone could register), while they and their client are active. */
async function clientPerson(db: ReturnType<typeof createAdminClient>, user: { id: string; email?: string | null }): Promise<ChatUser | null> {
  const { data } = await db.from('chat_client_users').select('id, name, workspace_id, chat_clients!inner(name, status)').eq('user_id', user.id).eq('active', true).maybeSingle();
  const c = (data as any)?.chat_clients; const client = Array.isArray(c) ? c[0] : c;
  if (!data || client?.status !== 'active') return null;
  const ws = (data as any).workspace_id as string;
  await db.from('chat_client_users').update({ last_seen_at: new Date().toISOString() }).eq('id', (data as any).id);
  return { userId: user.id, name: String((data as any).name), email: user.email || '', role: 'client', workspaceId: ws, client: { id: ws, name: String(client.name) } };
}

/** Who may change the AI Kamus (the Sales Deck, the bot's script and settings). Everyone with a chat role may read it and ask it questions. */
export const BIBLE_EDITORS = ['founder', 'superadmin', 'admin'] as const;
/** The BOD (founder and superadmin): the only ones who see and change the Skenario flows. */
export const BOD_ROLES = ['founder', 'superadmin'] as const;
