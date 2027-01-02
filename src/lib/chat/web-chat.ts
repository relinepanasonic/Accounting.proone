/** Fefe on the public website: reads the settings, answers a question, and puts a visitor who left a number into the sales inbox. */
import Anthropic from '@anthropic-ai/sdk';
import { createAdminClient } from '@/lib/api/supabase-admin';
import { askBotModel } from '@/lib/wa/bot/model';
import { loadKnowledge } from './bible';
import { autoStage } from './pipeline';
import { alertPeople } from '@/lib/wa/team-alerts';
import { asksAboutFees, asksNews, findFees, makeLimiter, wantsToBuy, webPrompt, type FeeData, type WebTurn } from './web-chat-rules';

const FEES_URL = 'https://profesoronline.id/calculator/fees.json';
let feeCache: { at: number; data: FeeData } | null = null;

async function fees(): Promise<FeeData | null> {
  if (feeCache && Date.now() - feeCache.at < 6 * 3600000) return feeCache.data;
  try {
    const res = await fetch(FEES_URL, { cache: 'no-store', signal: AbortSignal.timeout(6000) });
    if (!res.ok) return feeCache?.data ?? null;
    feeCache = { at: Date.now(), data: (await res.json()) as FeeData };
    return feeCache.data;
  } catch { return feeCache?.data ?? null; }
}

/** The workspace of the WhatsApp sales number, and the bot's settings there. Null when the bot is switched off. */
async function salesBot() {
  const db = createAdminClient();
  const { data: devs } = await db.from('wa_devices').select('id, workspace_id, phone').eq('role', 'sales').eq('active', true).eq('is_client', false);
  const device = ((devs || []) as Array<{ id: string; workspace_id: string; phone: string }>).find((d) => !/^(ig|fb):/.test(d.phone));
  if (!device) return null;
  const { data: cfg } = await db.from('wa_bot_config').select('enabled, persona_name, company_name').eq('workspace_id', device.workspace_id).maybeSingle();
  return (cfg as any)?.enabled ? { device, cfg: cfg as { persona_name: string; company_name: string } } : null;
}

/** `must`: the model has to search (a question about what is happening now; left to itself it answers from memory). */
async function searched(system: string, prompt: string, must = false): Promise<{ text: string; sources: string[] }> {
  const res = await new Anthropic({ timeout: 35000, maxRetries: 0 }).messages.create({
    model: 'claude-haiku-4-5', max_tokens: 900, system,
    tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 2 }],
    ...(must ? { tool_choice: { type: 'tool' as const, name: 'web_search' } } : {}),
    messages: [{ role: 'user', content: prompt }],
  });
  // only the text after the last search result is the answer
  const after = res.content.map((b) => b.type).lastIndexOf('web_search_tool_result');
  let text = ''; const urls = new Set<string>();
  for (const b of res.content.slice(after + 1)) {
    if (b.type !== 'text') continue;
    text += b.text;
    for (const c of b.citations ?? []) if (c.type === 'web_search_result_location') urls.add(c.url);
  }
  if (!text.trim()) throw new Error('empty answer');
  return { text: text.trim(), sources: [...urls].slice(0, 3) };
}

export async function answerWeb(turns: WebTurn[], english: boolean, chinese = false): Promise<{ reply: string; sources: string[] } | null> {
  const bot = await salesBot();
  if (!bot) return null;
  const visitor = turns.filter((t) => t.from === 'visitor').map((t) => t.text);
  const last = visitor[visitor.length - 1] ?? '';
  const data = visitor.slice(-2).some(asksAboutFees) ? await fees() : null;
  const rows = data ? findFees(data, findFees(data, last).length ? last : visitor.slice(-2).join(' ')) : [];
  const { system, prompt } = webPrompt({
    persona: bot.cfg.persona_name, company: bot.cfg.company_name, knowledge: await loadKnowledge(bot.device.workspace_id),
    turns, fees: rows, feeDate: data?.updated ?? null, english, chinese,
    today: new Intl.DateTimeFormat('id-ID', { dateStyle: 'long', timeZone: 'Asia/Jakarta' }).format(new Date()),
  });
  let out: { text: string; sources: string[] };
  try {
    out = asksNews(last)
      ? await searched(system, prompt, true).catch((e) => { console.error('web fefe forced search failed', e); return searched(system, prompt); })
      : await searched(system, prompt);
  }
  catch (e) {
    console.error('web fefe search failed', e);
    const plain = await askBotModel(`${system}\n\nPencarian web sedang tidak tersedia: jangan menyebut berita terbaru.`, prompt, { json: false });
    out = { text: plain.text.trim(), sources: [] };
  }
  return { reply: out.text.replace(/\*+/g, '').slice(0, 1200), sources: out.sources };
}

/**
 * A visitor left a number: the chat appears in the sales inbox with what was asked, so the team (and Fefe) can follow up.
 * NOTHING is sent to the number from here: it is not verified, anyone could type someone else's.
 */
export async function saveWebLead(lead: { phone: string; name: string; turns: WebTurn[] }): Promise<boolean> {
  const bot = await salesBot();
  if (!bot) return false;
  const db = createAdminClient();
  const ws = bot.device.workspace_id;
  const now = new Date().toISOString();

  const { data: existing } = await db.from('wa_groups').select('id').eq('workspace_id', ws).eq('wa_id', lead.phone).maybeSingle();
  let groupId = (existing as any)?.id as string | undefined;
  const isNew = !groupId;
  if (!groupId) {
    const { data, error } = await db.from('wa_groups').insert({ workspace_id: ws, device_id: bot.device.id, wa_id: lead.phone, is_group: false, name: lead.name || null, last_message_at: now }).select('id').single();
    if (error || !data) throw new Error(`web lead chat failed: ${error?.message}`);
    groupId = (data as any).id as string;
  }

  const asked = lead.turns.filter((t) => t.from === 'visitor').map((t) => `- ${t.text}`).join('\n');
  const buy = wantsToBuy(lead.turns);
  const body = `[Dari chat website${buy ? ', SIAP BAYAR' : ''}, nomor belum diverifikasi]\nNama: ${lead.name || '-'}\nSetuju dihubungi lewat WhatsApp.\nYang ditanyakan:\n${asked || '- (belum bertanya)'}`.slice(0, 1500);
  const { error: mErr } = await db.from('wa_messages').insert({
    workspace_id: ws, group_id: groupId, sender_phone: lead.phone, sender_name: lead.name || null, body, is_from_me: false,
    dedupe_key: `webchat:${crypto.randomUUID()}`, sent_at: now, source: 'webhook', raw: { webchat: true },
  });
  if (mErr) throw new Error(`web lead message failed: ${mErr.message}`);
  await db.from('wa_groups').update({ last_message_at: now }).eq('id', groupId);

  // only a number with no chat yet becomes a pipeline lead by itself: an existing customer's deal is not touched by an unverified form
  if (isNew) await autoStage(ws, groupId, lead.phone, { text: '', lead: { name: lead.name || `Website ${lead.phone.slice(-4)}` } });

  if (buy) {
    // money is handled by a person: the bot stays quiet in this chat, and the founders get a WhatsApp alert (the numbers the BOD report goes to)
    await db.from('wa_bot_chats').upsert({ group_id: groupId, workspace_id: ws, status: 'human', reason: 'Website: siap bayar', updated_at: now }, { onConflict: 'group_id' }).then(() => undefined, () => undefined);
    // awaited: on a serverless function work left running after the reply can be cut off. alertPeople never throws.
    if (buyAlerts('all')) await alertPeople(ws, BUY_ALERT_TO, buyAlertText(lead, asked));
  }
  return true;
}

/** Who hears about a visitor who wants to pay, and at most how many such alerts a day (the form is public: this caps a prank). */
const BUY_ALERT_TO = ['Nico', 'Herlan'];
const buyAlerts = makeLimiter(20, 86400000);

export function buyAlertText(lead: { phone: string; name: string }, asked: string): string {
  return [
    'Fefe website: calon pembeli SIAP BAYAR',
    `Nama: ${lead.name || '-'}`,
    `WhatsApp: wa.me/${lead.phone} (belum diverifikasi, sapa dulu dan pastikan dia yang mengisi)`,
    'Yang ditanyakan:',
    asked || '- (belum bertanya)',
    '',
    'Chatnya ada di inbox sales, bot sudah berhenti di chat ini. Kirim link atau rekening resmi setelah nomornya dipastikan.',
  ].join('\n').slice(0, 1500);
}
