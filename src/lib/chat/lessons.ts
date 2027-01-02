import { createAdminClient } from '@/lib/api/supabase-admin';
import { askBotModel } from '@/lib/wa/bot/model';
import { forget } from './cache';
import { LESSON_SYSTEM, norm, pairsFrom, parseLessons, scrub, type Msg, type Pair } from './lessons-rules';

/**
 * Fefe learns from the team (server side). Once a week (and on request) it collects: the staff's replies typed in the dashboard (the AI turns them into general
 * question-and-answer lessons), and the questions Fefe could not answer (the team writes the answer). A person approves each one in AI Kamus; only approved
 * lessons are added to Fefe's knowledge. Chats marked "not a lead", team numbers and groups are never read.
 */
type Fail = { ok: false; status: number; error: string };
const fail = (status: number, error: string): Fail => ({ ok: false, status, error });
const LOOK_BACK_DAYS = 30;

export async function collectLessons(ws: string): Promise<{ ok: true; added: number; gaps: number }> {
  const db = createAdminClient();
  const since = new Date(Date.now() - LOOK_BACK_DAYS * 86400000).toISOString();
  const [{ data: ignored }, { data: have }, { data: staffMsgs }, { data: handoffs }] = await Promise.all([
    db.from('chat_state').select('group_id').eq('workspace_id', ws).eq('ignored', true),
    db.from('fefe_lessons').select('source_key, question').eq('workspace_id', ws).limit(3000),
    db.from('wa_messages').select('group_id').eq('workspace_id', ws).eq('source', 'dashboard').eq('is_from_me', true).gte('sent_at', since).limit(1000),
    db.from('wa_bot_log').select('id, group_id, in_reply_to').eq('workspace_id', ws).eq('handoff', true).gte('created_at', since).order('created_at', { ascending: false }).limit(200),
  ]);
  const skip = new Set(((ignored || []) as any[]).map((x) => x.group_id));
  const keys = new Set(((have || []) as any[]).map((x) => x.source_key as string));
  const seenQ = new Set(((have || []) as any[]).map((x) => norm(x.question)));
  const ids = [...new Set([...((staffMsgs || []) as any[]), ...((handoffs || []) as any[])].map((x) => x.group_id))].filter((g) => g && !skip.has(g));
  if (!ids.length) return { ok: true, added: 0, gaps: 0 };
  const { data: groups } = await db.from('wa_groups').select('id, name, is_group').in('id', ids);
  const info = new Map(((groups || []) as any[]).filter((g) => !g.is_group).map((g) => [g.id as string, String(g.name || '')]));

  // 1. the staff's replies
  const pairs: Pair[] = [];
  for (const g of [...new Set(((staffMsgs || []) as any[]).map((x) => x.group_id as string))]) {
    if (!info.has(g) || skip.has(g)) continue;
    const { data } = await db.from('wa_messages').select('id, body, is_from_me, source, sent_at').eq('group_id', g).gte('sent_at', since).order('sent_at', { ascending: true }).limit(200);
    const msgs: Msg[] = ((data || []) as any[]).map((x) => ({ id: x.id, body: x.body, fromUs: x.is_from_me, source: x.source, at: x.sent_at }));
    for (const p of pairsFrom(msgs)) if (!keys.has(p.key)) pairs.push({ key: p.key, question: scrub(p.question, info.get(g)), answer: scrub(p.answer, info.get(g)) });
  }
  let added = 0;
  for (let i = 0; i < Math.min(pairs.length, 36); i += 6) {
    const batch = pairs.slice(i, i + 6);
    try {
      const out = await askBotModel(LESSON_SYSTEM, batch.map((p, n) => `Contoh ${n}\nCalon pelanggan: ${p.question}\nStaf: ${p.answer}`).join('\n\n'));
      for (const l of parseLessons(out.text, batch.length)) {
        if (seenQ.has(norm(l.question))) continue;
        const { error } = await db.from('fefe_lessons').insert({ workspace_id: ws, kind: 'answer', topic: l.topic || null, question: scrub(l.question), answer: scrub(l.answer), source_key: batch[l.i].key });
        if (!error) { added++; seenQ.add(norm(l.question)); }
      }
    } catch (e) { console.error('lesson batch failed', e); }
  }

  // 2. what Fefe could not answer (she handed the chat to a person)
  let gaps = 0;
  for (const h of (handoffs || []) as any[]) {
    if (gaps >= 15) break;
    const key = `gap:${h.id}`;
    if (!info.has(h.group_id) || skip.has(h.group_id) || keys.has(key)) continue;
    const q = scrub(String(h.in_reply_to || ''), info.get(h.group_id)).slice(0, 400);
    if (q.length < 15 || q.startsWith('(') || seenQ.has(norm(q))) continue;
    const { error } = await db.from('fefe_lessons').insert({ workspace_id: ws, kind: 'gap', question: q, answer: '', source_key: key });
    if (!error) { gaps++; seenQ.add(norm(q)); }
  }
  return { ok: true, added, gaps };
}

export async function listLessons(ws: string) {
  const db = createAdminClient();
  const cols = 'id, kind, topic, question, answer, status, created_at, decided_by';
  const [{ data: waiting }, { data: approved }] = await Promise.all([
    db.from('fefe_lessons').select(cols).eq('workspace_id', ws).eq('status', 'suggested').order('created_at', { ascending: false }).limit(100),
    db.from('fefe_lessons').select(cols).eq('workspace_id', ws).eq('status', 'approved').order('decided_at', { ascending: false }).limit(200),
  ]);
  return { waiting: waiting || [], approved: approved || [] };
}

/** Approve (with the edited text) or reject one lesson. Rejecting an approved one removes it from Fefe's knowledge. */
export async function decideLesson(ws: string, body: any, by: string): Promise<{ ok: true } | Fail> {
  const id = String(body?.id ?? '');
  const approve = body?.action === 'approve';
  if (!approve && body?.action !== 'reject') return fail(400, 'Unknown action.');
  const patch: Record<string, unknown> = { status: approve ? 'approved' : 'rejected', decided_by: by, decided_at: new Date().toISOString() };
  if (approve) {
    const question = String(body?.question ?? '').trim().slice(0, 400);
    const answer = String(body?.answer ?? '').trim().slice(0, 900);
    if (!question || !answer) return fail(400, 'Write both the question and the answer.');
    patch.question = question; patch.answer = answer;
  }
  const { data, error } = await createAdminClient().from('fefe_lessons').update(patch).eq('id', id).eq('workspace_id', ws).select('id');
  if (error) return fail(500, error.message);
  if (!data?.length) return fail(404, 'Lesson not found.');
  forget(`knowledge:${ws}`);
  return { ok: true };
}

/** The clock: once a week, Monday from 08:00 Jakarta. Never throws. */
export async function runLessonCollection(now = new Date()): Promise<number> {
  try {
    const j = new Date(now.getTime() + 7 * 3600000);
    if (j.getUTCDay() !== 1 || j.getUTCHours() < 8) return 0;
    const db = createAdminClient();
    const before = new Date(now.getTime() - 6 * 86400000).toISOString();
    const { data: cfgs } = await db.from('wa_bot_config').select('workspace_id').eq('is_client', false).or(`lessons_at.is.null,lessons_at.lt.${before}`).limit(20);
    let n = 0;
    for (const c of (cfgs || []) as Array<{ workspace_id: string }>) {
      await db.from('wa_bot_config').update({ lessons_at: now.toISOString() }).eq('workspace_id', c.workspace_id);       // claimed first
      const r = await collectLessons(c.workspace_id);
      n += r.added + r.gaps;
    }
    return n;
  } catch (e) { console.error('lesson collection failed', e); return 0; }
}
