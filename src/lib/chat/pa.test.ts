import { describe, it, expect, vi } from 'vitest';
vi.mock('@/lib/api/supabase-admin', () => ({ createAdminClient: () => ({}) }));
vi.mock('@/lib/wa/bot/model', () => ({ askBotModel: vi.fn() }));
import { looksLikeMeeting, parseMeetingAi, parseMeetingTemplate } from './pa';
import { guestsIn } from './pa-rules';

const NOW = new Date('2026-11-18T03:00:00Z');       // 10:00 WIB, Wednesday 18 Nov 2026

describe('a meeting told to Fefe', () => {
  it('the template', () => {
    const t = parseMeetingTemplate('Hi Fefe\nMeeting Offline\nDengan: Brand X\nTanggal: 19 Nov 26\nJam: 14.00\nLokasi: Kopi Kenangan, Medan\nDurasi: 90', NOW);
    expect(t).toMatchObject({ withWhom: 'Brand X', place: 'Kopi Kenangan, Medan', minutes: 90 });
    expect(t?.start?.toISOString()).toBe('2026-11-19T07:00:00.000Z');
  });
  it('the template with a missing time keeps what it has', () => {
    const t = parseMeetingTemplate('Hi Fefe\nMeeting Offline\nDengan: Brand X\nTanggal: besok\nJam:\nLokasi:', NOW);
    expect(t?.withWhom).toBe('Brand X'); expect(t?.start).toBeNull(); expect(t?.minutes).toBe(60);
  });
  it("the team's own template", () => {
    const t = parseMeetingTemplate(['Hi Fefe', 'Saya ada meeting dengan', 'Brand: Kidsmom', 'Nama: Bu Rina', '', 'tanggal: 19 Nov 26', 'jam: 14.00', '', 'Tolong masukkan ke calendar'].join(String.fromCharCode(10)), NOW);
    expect(t).toMatchObject({ withWhom: 'Kidsmom', pic: 'Bu Rina' });
    expect(t?.start?.toISOString()).toBe('2026-11-19T07:00:00.000Z');
  });
  it("the team's template with only a name, or with the time left empty", () => {
    const only = parseMeetingTemplate(['Hi Fefe', 'Saya ada meeting dengan', 'Brand:', 'Nama: Bu Rina', 'tanggal: besok', 'jam:', 'Tolong masukkan ke calendar'].join(String.fromCharCode(10)), NOW);
    expect(only?.withWhom).toBe('Bu Rina'); expect(only?.start).toBeNull();
  });
  it('a message that is not the template is not read as one', () => {
    expect(parseMeetingTemplate('Hi Fefe\nNama Toko: A', NOW)).toBeNull();
  });
  it('words that look like a meeting request, with a day or a time', () => {
    for (const t of ['Hi Fefe, meeting offline dengan Brand X besok jam 14.00 di Kopi Kenangan', 'tlng bwtin aku jadwal meeting dengan william hari kamis', 'catat ketemu Bu Tati 20 Nov jam 10', 'ada kunjungan ke toko Maju tanggal 25/11/2026']) expect(looksLikeMeeting(t)).toBe(true);
  });
  it('and ones that do not', () => {
    for (const t of ['Hi Fefe masukkan Bu Tati brand furniture 0812', 'Hi Fefe ID 1042 pindah ke Warm', 'meeting tadi lancar', 'besok libur']) expect(looksLikeMeeting(t)).toBe(false);
  });
});

describe('other people to invite', () => {
  it('one or many emails, written anywhere, without doubles', () => {
    const g = guestsIn('Hi Fefe, meeting dengan Brand X besok jam 14.00, undang Budi@Gmail.com, sari.w@perusahaan.co.id dan budi@gmail.com.');
    expect(g.emails).toEqual(['budi@gmail.com', 'sari.w@perusahaan.co.id']);
    expect(g.bad).toEqual([]);
    expect(g.rest).not.toContain('@');
  });
  it('the template with a list of emails, also on their own lines', () => {
    const nl = String.fromCharCode(10);
    const g = guestsIn(['Hi Fefe', 'Saya ada meeting dengan', 'Brand: Kidsmom', 'tanggal: 19 Nov 26', 'jam: 14.00', 'email undangan:a@gmail.com; b@gmail.com', '*c@gmail.com*', 'Tolong masukkan ke calendar'].join(nl));
    expect(g.emails).toEqual(['a@gmail.com', 'b@gmail.com', 'c@gmail.com']);
    expect(parseMeetingTemplate(g.rest, NOW)).toMatchObject({ withWhom: 'Kidsmom' });
  });
  it('a broken address is reported, an @ used for a place is left alone', () => {
    const g = guestsIn('ketemu besok jam 10 @ Kopi Kenangan, undang budi@gmail');
    expect(g.emails).toEqual([]); expect(g.bad).toEqual(['budi@gmail']);
    expect(g.rest).toContain('@ Kopi Kenangan');
  });
});

describe('the AI answer about a meeting', () => {
  it('is read, with the time in Jakarta', () => {
    const r = parseMeetingAi('{"meeting":true,"dengan":"Brand X","mulai":"2026-11-19T14:00","menit":45,"lokasi":"Kopi Kenangan"}');
    expect(r).toMatchObject({ meeting: true, withWhom: 'Brand X', minutes: 45, place: 'Kopi Kenangan' });
    expect(r?.start?.toISOString()).toBe('2026-11-19T07:00:00.000Z');
  });
  it('no time, an odd length, or not a meeting', () => {
    expect(parseMeetingAi('{"meeting":true,"dengan":"X","mulai":"","menit":5}')).toMatchObject({ start: null, minutes: 60 });
    expect(parseMeetingAi('{"meeting":false}')?.meeting).toBe(false);
    expect(parseMeetingAi('hmm')).toBeNull();
  });
});
