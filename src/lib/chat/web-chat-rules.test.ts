import { describe, expect, it } from 'vitest';
import { cleanLead, cleanTurns, findFees, makeLimiter, wantsToBuy, type FeeData } from './web-chat-rules';

const data: FeeData = { updated: '2026-10-14', tiers: [[8.25], [10.2]], platforms: {
  shopee: { cats: [['Pakaian Wanita', [['Atasan', [['Kaos, Kemeja', 0, 1]]]]]] },
  tiktok: { cats: [['Makanan', [['Camilan', [['Keripik', 1, -1]]]]]] },
} };

describe('web chat rules', () => {
  it('needs consent and an Indonesian number', () => {
    expect(cleanLead({ phone: '081234567890' }).ok).toBe(false);
    expect(cleanLead({ phone: '123', consent: true }).ok).toBe(false);
    const ok = cleanLead({ phone: '0812-3456-7890', name: 'Budi', consent: true });
    expect(ok.ok && ok.phone).toBe('6281234567890');
  });
  it('caps what a visitor sends', () => {
    const turns = cleanTurns(Array.from({ length: 30 }, () => ({ from: 'visitor', text: 'a'.repeat(900) })));
    expect(turns).toHaveLength(10);
    expect(turns[0].text).toHaveLength(500);
  });
  it('finds the fee of a product', () => {
    expect(findFees(data, 'berapa komisi shopee untuk kaos?')[0]).toContain('8,25%');
    expect(findFees(data, 'berapa komisi hari ini?')).toEqual([]);
    expect(findFees(data, 'komisi shopee keripik')).toEqual([]);
  });
  it('spots a visitor who wants to pay us, not a seller talking about their own orders', () => {
    const v = (text: string) => [{ from: 'visitor' as const, text }];
    for (const t of ['Saya mau bayar paket 3 bulan', 'Cara bayarnya gimana kak?', 'mau daftar workshop', 'nomor rekeningnya berapa?', 'How do I pay?', 'I want to subscribe', '我想购买计算器'])
      expect(wantsToBuy(v(t))).toBe(true);
    for (const t of ['harga beli saya 50rb', 'saya bayar iklan 1 juta sehari', 'order saya turun', 'pembeli sering cancel', 'berapa komisi shopee?'])
      expect(wantsToBuy(v(t))).toBe(false);
    expect(wantsToBuy([{ from: 'fefe', text: 'Mau bayar sekarang?' }])).toBe(false);
  });
  it('limits per key', () => {
    const limit = makeLimiter(2, 1000);
    expect([limit('a', 0), limit('a', 1), limit('a', 2), limit('a', 2000)]).toEqual([true, true, false, true]);
  });
});
