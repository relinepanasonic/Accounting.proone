import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';
import { clearCache } from './cache';

/** A client must never see, or write as, another company. A small in-memory database, and the real code on top of it. */
const A = '11111111-1111-4111-8111-aaaaaaaaaaaa'; const B = '11111111-1111-4111-8111-bbbbbbbbbbbb'; const HOME = '11111111-1111-4111-8111-000000000000';
let T: Record<string, any[]>; let tokens: Record<string, string>; let broken = '';
const getUser = vi.fn();
function query(table: string) {
  const tests: Array<(r: any) => boolean> = []; let patch: any = null; let insert: any = null; let del = false;
  const run = () => {
    if (broken === table) return { data: null, error: { message: 'down' } };
    if (insert) { const old = T[table].find((r) => r.wa_id === insert.wa_id); if (old) Object.assign(old, insert); else T[table].push({ ...insert }); return { data: [insert], error: null }; }
    const rows = (T[table] || []).filter((r) => tests.every((t) => t(r)));
    if (patch) rows.forEach((r) => Object.assign(r, patch));
    if (del) T[table] = T[table].filter((r) => !rows.includes(r));
    return { data: rows.map((r) => ({ ...r, chat_clients: T.chat_clients.find((c) => c.workspace_id === r.workspace_id) })), error: null };
  };
  const q: any = {
    select: () => q, order: () => q, limit: () => q, update: (p: any) => { patch = p; return q; }, upsert: (r: any) => { insert = r; return q; }, delete: () => { del = true; return q; },
    eq: (k: string, v: any) => { tests.push((r) => r[k] === v); return q; }, gt: (k: string, v: any) => { tests.push((r) => r[k] > v); return q; },
    ilike: (k: string, v: string) => { tests.push((r) => r[k] === v); return q; },
    maybeSingle: async () => { const r = run(); return { data: r.data?.[0] ?? null, error: r.error }; }, then: (ok: any, no: any) => Promise.resolve(run()).then(ok, no),
  };
  return q;
}
vi.mock('@/lib/api/supabase-admin', () => ({ createAdminClient: () => ({ auth: { getUser: (...a: any[]) => getUser(...a) }, from: query, rpc: async (_: string, p: any) => ({ data: tokens[p.p_ws] ?? null, error: null }) }) }));
vi.mock('@/lib/auth/founders', () => ({ isFounderEmail: (e?: string) => e === 'nico@home.test' }));
vi.mock('./staff-commands', () => ({ staffOf: async (_: string, wa: string) => (wa === '628999' ? { name: 'Nico' } : null) }));
import { chatUser } from './auth';
import { chatRoute } from './http';
import { sendKeyFor } from './client-send';
import { sharedClientFor } from './clients';

beforeEach(() => {
  clearCache(); broken = ''; tokens = { [B]: 'KEY-B' }; process.env.FONNTE_TOKEN_SALES = 'KEY-HOME';
  T = {
    wa_devices: [{ id: 'd0', workspace_id: HOME, phone: '628100', role: 'sales', active: true, is_client: false }, { id: 'dA', workspace_id: A, phone: '628100', role: 'sales', active: true, is_client: true }, { id: 'dB', workspace_id: B, phone: '628200', role: 'sales', active: true, is_client: true }],
    chat_clients: [{ workspace_id: A, name: 'Kopi', code: 'KOPI1234', number_mode: 'shared', status: 'active' }, { workspace_id: B, name: 'Baju', code: 'BAJU1234', number_mode: 'own', status: 'active' }],
    chat_client_users: [{ id: 'x1', workspace_id: A, user_id: 'uA', name: 'Ani', email: 'ani@kopi.test', active: true }],
    workspace_members: [{ workspace_id: HOME, user_id: 'uS', role: 'sales' }], wa_bot_config: [], chat_shared_routes: [],
    wa_groups: [{ id: 'g0', workspace_id: HOME }, { id: 'gA', workspace_id: A }, { id: 'gB', workspace_id: B }],
  };
});
const as = (id: string, email: string, client?: string) => { getUser.mockResolvedValue({ data: { user: { id, email, user_metadata: {} } }, error: null }); return new Request('https://erp.test/x', { method: 'GET', headers: { Authorization: `Bearer a.b.${id}`, ...(client ? { 'x-chat-client': client } : {}) } }); };

describe('who someone is', () => {
  it('a client person works in their own company only, whatever company they ask for', async () => {
    for (const ask of [undefined, B, HOME]) expect(await chatUser(as('uA', 'ani@kopi.test', ask))).toMatchObject({ role: 'client', workspaceId: A });
  });
  it('an account with the same email that is not the one we made gets nothing', async () => { expect(await chatUser(as('uFake', 'ani@kopi.test'))).toBeNull(); });
  it('no access when the person or the client is paused', async () => {
    T.chat_client_users[0].active = false; expect(await chatUser(as('uA', 'ani@kopi.test'))).toBeNull();
    clearCache(); T.chat_client_users[0].active = true; T.chat_clients[0].status = 'paused'; expect(await chatUser(as('uA', 'ani@kopi.test'))).toBeNull();
  });
  it('our founder can open a client, and then has client rights only; a company that is no client is refused', async () => {
    expect(await chatUser(as('uN', 'nico@home.test', B))).toMatchObject({ role: 'client', workspaceId: B, staff: true });
    expect(await chatUser(as('uN', 'nico@home.test'))).toMatchObject({ role: 'founder', workspaceId: HOME });
    expect(await chatUser(as('uN', 'nico@home.test', HOME))).toBeNull();
  });
  it('a salesperson cannot open a client', async () => { expect(await chatUser(as('uS', 's@home.test', B))).toMatchObject({ role: 'sales', workspaceId: HOME }); });
});

describe('what a client may call', () => {
  it('only routes that say so', async () => {
    const open = chatRoute(async ({ me }) => ({ ws: me.workspaceId }), { client: true, roles: ['founder'] }); const shut = chatRoute(async () => ({ secret: 1 }));
    expect(await (await open(as('uA', 'ani@kopi.test'))).json()).toEqual({ ws: A });
    expect((await shut(as('uA', 'ani@kopi.test'))).status).toBe(403);
  });
  it('the open routes are exactly these, and every one works on the person\'s own company', () => {
    const root = join(process.cwd(), 'src/app/api/v1/chat'); const open: string[] = [];
    const walk = (d: string) => readdirSync(d).forEach((f) => { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (f === 'route.ts') { const s = readFileSync(p, 'utf8'); if (/client: true/.test(s)) { const n = p.slice(root.length + 1).replace(/\\/g, '/').replace('/route.ts', ''); open.push(n); if (n !== 'me') expect(s, n).toContain('me.workspaceId'); } } });
    walk(root);
    expect(open.sort()).toEqual(['bible', 'bible/[id]', 'bible/ask', 'bible/ingest', 'bible/settings', 'bible/upload-url', 'conversations', 'conversations/[id]', 'conversations/[id]/ignore', 'conversations/[id]/labels', 'conversations/[id]/notes', 'conversations/[id]/resolve', 'conversations/[id]/sale', 'conversations/[id]/send', 'conversations/[id]/status', 'conversations/[id]/suggest', 'labels', 'labels/[id]', 'me', 'products', 'products/[id]', 'quick-replies', 'quick-replies/[id]', 'stats'].sort());
  });
});

describe('the number a message goes out from', () => {
  it('ours for our chats and for a client that shares Fefe; the client\'s own key for a client with a number', async () => {
    expect(await sendKeyFor('g0')).toEqual({ ok: true, token: 'KEY-HOME' }); expect(await sendKeyFor('gA')).toEqual({ ok: true, token: 'KEY-HOME' }); expect(await sendKeyFor('gB')).toEqual({ ok: true, token: 'KEY-B' });
  });
  it('never ours when the client\'s key is missing or the chat cannot be checked', async () => {
    tokens = {}; expect((await sendKeyFor('gB')).ok).toBe(false); expect((await sendKeyFor('unknown')).ok).toBe(false);
    clearCache(); broken = 'chat_clients'; expect((await sendKeyFor('gB')).ok).toBe(false);
  });
});

describe('Fefe\'s shared number', () => {
  const msg = (chatId: string, body: string) => ({ chatId, body, isGroup: false, isFromMe: false } as any); const home = T_home();
  function T_home() { return { workspace_id: HOME, phone: '628100' }; }
  it('a message with the code, and the next ones without it, go to that client; anyone else is ours', async () => {
    expect(await sharedClientFor(home, msg('628777', 'berapa harganya?'))).toBeNull();
    expect(await sharedClientFor(home, msg('628777', 'Halo Kopi. #KOPI1234'))).toMatchObject({ id: 'dA', workspace_id: A });
    expect(await sharedClientFor(home, msg('628777', 'berapa harganya?'))).toMatchObject({ workspace_id: A });
    expect(await sharedClientFor(home, msg('628778', 'berapa harganya?'))).toBeNull();
  });
  it('ends after 30 days, for our own team after 30 minutes, and with #PROF', async () => {
    const t0 = new Date('2027-01-01T00:00:00Z'); const later = (min: number) => new Date(t0.getTime() + min * 60_000);
    await sharedClientFor(home, msg('628777', '#KOPI1234'), t0); expect(await sharedClientFor(home, msg('628777', 'hai'), later(31 * 1440))).toBeNull();
    await sharedClientFor(home, msg('628999', '#KOPI1234'), t0); expect(await sharedClientFor(home, msg('628999', 'hi fefe'), later(31))).toBeNull();
    await sharedClientFor(home, msg('628777', '#KOPI1234')); await sharedClientFor(home, msg('628777', '#PROF')); expect(await sharedClientFor(home, msg('628777', 'hai'))).toBeNull();
  });
  it('the code of a client with an own number does nothing here', async () => { expect(await sharedClientFor(home, msg('628777', '#BAJU1234'))).toBeNull(); });
  it('says so when the database is down instead of treating the message as ours', async () => { broken = 'chat_shared_routes'; await expect(sharedClientFor(home, msg('628777', 'hai'))).rejects.toThrow(); });
});
