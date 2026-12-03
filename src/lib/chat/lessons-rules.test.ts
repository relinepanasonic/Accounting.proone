import { describe, it, expect } from 'vitest';
import { lessonsBlock, pairsFrom, parseLessons, scrub } from './lessons-rules';

const m = (id: string, fromUs: boolean, body: string, source = 'webhook', at = id) => ({ id, fromUs, body, source, at });

describe('learning from the team', () => {
  it('pairs a staff reply with what the lead asked just before', () => {
    const r = pairsFrom([m('1', false, 'kak bisa bantu toko tiktok?'), m('2', true, 'Bisa kak, tim kami bantu toko TikTok juga.', 'dashboard')]);
    expect(r).toEqual([{ key: 'msg:2', question: 'kak bisa bantu toko tiktok?', answer: 'Bisa kak, tim kami bantu toko TikTok juga.' }]);
  });
  it('never learns from the bot or a broadcast, and the bot reply ends the question', () => {
    expect(pairsFrom([m('1', false, 'harga?'), m('2', true, 'Harga dijelaskan saat konsultasi ya kak', 'bot'), m('3', true, 'Tambahan dari saya untuk kakak ya', 'dashboard')])).toEqual([]);
    expect(pairsFrom([m('1', false, 'halo'), m('2', true, 'Info promo bulan ini untuk kakak', 'broadcast')])).toEqual([]);
  });
  it('takes out numbers, emails and the name', () => {
    expect(scrub('Siap kak Budi, WA 0812-3456-7890 atau budi@x.com', 'Budi Santoso')).toBe('Siap kak [nama], WA [nomor] atau [email]');
  });
  it('reads only the usable lessons from the AI', () => {
    const r = parseLessons('[{"i":0,"pakai":true,"topik":"t","tanya":"q","jawab":"a"},{"i":1,"pakai":false},{"i":9,"pakai":true,"tanya":"q","jawab":"a"}]', 2);
    expect(r).toEqual([{ i: 0, topic: 't', question: 'q', answer: 'a' }]);
    expect(parseLessons('maaf', 2)).toEqual([]);
  });
  it('adds approved lessons to the knowledge, within a size', () => {
    expect(lessonsBlock([])).toBe('');
    expect(lessonsBlock([{ question: 'q1', answer: 'a1' }])).toContain('Tanya: q1\nJawab: a1');
    expect(lessonsBlock(Array.from({ length: 500 }, () => ({ question: 'q'.repeat(50), answer: 'a'.repeat(50) }))).length).toBeLessThan(6300);
  });
});
