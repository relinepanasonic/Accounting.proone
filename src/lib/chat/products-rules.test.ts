import { describe, it, expect } from 'vitest';
import { findProducts, parsePrice, parseProductList, productBlock, type Product } from './products-rules';

const p = (name: string, price: number | null = 1000, more: Partial<Product> = {}): Product => ({ id: name, name, price, unit: null, note: null, active: true, ...more });

describe('prices', () => {
  it('reads the ways people write Rupiah', () => {
    for (const [t, n] of [['Rp 1.250.000', 1250000], ['1,250,000', 1250000], ['25rb', 25000], ['1,5 jt', 1500000], ['25000', 25000], ['Rp25.000,-', 25000], ['25.000,00', 25000], ['', null], ['-', null]] as const) expect(parsePrice(t)).toBe(n);
  });
  it('never guesses', () => { for (const t of ['25.00.0', 'murah', '10-20rb', '1.5', '-5000']) expect(parsePrice(t)).toBeUndefined(); });
});

describe('a pasted list', () => {
  it('reads Excel columns, skips the titles, and names the lines it could not read', () => {
    const r = parseProductList('Nama\tHarga\tSatuan\tCatatan\r\nKopi Gayo\t85.000\t250 gr\tArabika\r\nTeh\tmurah\r\n\r\nGula\t\r\n');
    expect(r.items).toEqual([{ name: 'Kopi Gayo', price: 85000, unit: '250 gr', note: 'Arabika' }, { name: 'Gula', price: null, unit: null, note: null }]);
    expect(r.problems).toHaveLength(1); expect(r.problems[0]).toMatch(/^Line 3/);
  });
  it('keeps the last of two lines with the same name', () => { expect(parseProductList('Kopi; 1000\nkopi; 2000').items).toMatchObject([{ price: 2000 }]); });
});

describe('what Fefe reads', () => {
  it('gives a short list whole, with exact prices, without switched-off products', () => {
    const t = productBlock([p('Kopi Gayo', 85000, { unit: '250 gr' }), p('Lama', 1, { active: false }), p('Teh', null)], 'halo');
    expect(t).toContain('Kopi Gayo: Rp85.000 per 250 gr'); expect(t).toContain('Teh: harga belum diisi'); expect(t).not.toContain('Lama');
  });
  it('searches a long list, and says that there is more', () => {
    const many = [...Array.from({ length: 1500 }, (_, i) => p(`Barang nomor ${i}`, i)), p('Kopi Gayo Premium', 85000)];
    const t = productBlock(many, 'kak, berapa harga kopi gayo?');
    expect(t).toContain('Kopi Gayo Premium: Rp85.000'); expect(t).toContain('1501 produk'); expect(t.length).toBeLessThan(4000);
    expect(productBlock(many, 'halo kak')).toContain('belum ada yang cocok');
  });
  it('puts the best match first', () => { expect(findProducts([p('Teh Gayo'), p('Kopi Toraja'), p('Kopi Gayo')], 'kopi gayo').map((x) => x.name)[0]).toBe('Kopi Gayo'); });
  it('nothing for a company without products', () => { expect(productBlock([], 'kopi')).toBe(''); });
});
