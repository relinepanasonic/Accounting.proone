/**
 * Fefe learns from the team: pure rules (tested). A lesson is "when a lead asks this, we answer like that". Names, phone numbers and emails are taken out, and
 * nothing is used before a person approves it: a one-off discount or a promise of one salesperson must never become Fefe's habit.
 */
export interface Msg { id: string; body: string | null; fromUs: boolean; source: string | null; at: string }
export interface Pair { key: string; question: string; answer: string }

/** The team's own replies (typed in the dashboard), each with what the lead wrote just before it. The bot's messages and broadcasts are never learned from. */
export function pairsFrom(messages: Msg[]): Pair[] {
  const list = [...messages].sort((a, b) => a.at.localeCompare(b.at));
  const out: Pair[] = [];
  let asked: string[] = [];
  for (let i = 0; i < list.length; i++) {
    const m = list[i];
    const text = String(m.body || '').trim();
    if (!m.fromUs) { if (text) asked.push(text); continue; }
    if (m.source === 'dashboard' && text.length >= 15 && asked.length) out.push({ key: `msg:${m.id}`, question: asked.slice(-3).join('\n').slice(0, 600), answer: text.slice(0, 900) });
    asked = [];
  }
  return out;
}

/** Takes out phone numbers, emails and the lead's own name. */
export function scrub(text: string, name?: string | null): string {
  let t = String(text ?? '').replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]').replace(/(\+?62|\b0)[\s-]?8[\d\s-]{7,14}\d/g, '[nomor]');
  for (const part of String(name || '').split(/\s+/)) {
    const p = part.replace(/[^\p{L}]/gu, '');
    if (p.length >= 3) t = t.replace(new RegExp(`(?<![\\p{L}])${p}(?![\\p{L}])`, 'giu'), '[nama]');
  }
  return t.trim();
}

export const LESSON_SYSTEM = `Kamu merapikan contoh obrolan antara calon pelanggan dan staf sales menjadi pelajaran untuk asisten chat. Untuk setiap contoh, tulis pertanyaan umum dan jawaban umum berdasarkan HANYA isi balasan staf.
Aturan: hapus nama orang, nama toko, nomor dan data pribadi. Jangan menambah fakta. "pakai": false kalau balasannya hanya basa-basi, janji khusus untuk satu orang, diskon khusus, atau soal yang tidak bisa dipakai ulang.
Balas HANYA dengan array JSON: [{"i":0,"pakai":true,"topik":"harga","tanya":"...","jawab":"..."}]`;

export function parseLessons(text: string, count: number): Array<{ i: number; topic: string; question: string; answer: string }> {
  const m = /\[[\s\S]*\]/.exec(String(text ?? ''));
  if (!m) return [];
  let j: any;
  try { j = JSON.parse(m[0]); } catch { return []; }
  if (!Array.isArray(j)) return [];
  const s = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max);
  return j.filter((x) => x?.pakai === true && Number.isInteger(x.i) && x.i >= 0 && x.i < count).map((x) => ({ i: x.i as number, topic: s(x.topik, 40), question: s(x.tanya, 400), answer: s(x.jawab, 900) })).filter((x) => x.question && x.answer);
}

export const norm = (t: string) => String(t ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** The part of Fefe's knowledge made of approved lessons (newest first, kept to a size that fits). */
export function lessonsBlock(approved: Array<{ question: string; answer: string }>, max = 6000): string {
  let out = '';
  for (const l of approved) {
    const add = `\nTanya: ${l.question}\nJawab: ${l.answer}\n`;
    if (out.length + add.length > max) break;
    out += add;
  }
  return out ? `\n\nCONTOH JAWABAN TIM (sudah disetujui; ikuti isinya, tapi PENGETAHUAN di atas menang kalau berbeda)\n${out}` : '';
}
