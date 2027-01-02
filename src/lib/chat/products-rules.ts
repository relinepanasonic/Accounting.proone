/** A client's products and prices: reading a pasted list, and choosing which products Fefe gets to read for one question. Pure. */

export interface Product { id: string; name: string; price: number | null; unit: string | null; note: string | null; active: boolean; updated_at?: string }
export interface ProductInput { name: string; price: number | null; unit: string | null; note: string | null }

export const MAX_PRODUCTS = 3000;
/** Up to this many characters the whole list is given to the AI; a longer list is searched per question. */
export const FULL_LIST_CHARS = 9000;
export const TOP_MATCHES = 25;

/** "Rp 1.250.000", "1,250,000", "25rb", "1,5 jt" → Rupiah. Empty → null. Not a price → undefined (never guessed). */
export function parsePrice(raw: unknown): number | null | undefined {
  const t = String(raw ?? '').toLowerCase().replace(/rp\.?|idr/g, '').replace(/\s+/g, '').replace(/,-$|,00$|\.00$/, '');
  if (!t || t === '-') return null;
  const short = /^(\d+(?:[.,]\d{1,2})?)(rb|ribu|k|jt|juta)$/.exec(t);
  if (short) return Math.round(Number(short[1].replace(',', '.')) * (/^(jt|juta)$/.test(short[2]) ? 1_000_000 : 1000));
  if (/^\d+$/.test(t) || /^\d{1,3}([.,]\d{3})+$/.test(t)) { const n = Number(t.replace(/[.,]/g, '')); return n <= 1e12 ? n : undefined; }
  return undefined;
}

export function cleanProduct(i: any): { ok: true; value: ProductInput } | { ok: false; error: string } {
  const text = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
  const name = text(i?.name, 120);
  if (!name) return { ok: false, error: 'The product needs a name.' };
  const price = typeof i?.price === 'number' ? (Number.isFinite(i.price) && i.price >= 0 ? Math.round(i.price) : undefined) : parsePrice(i?.price);
  if (price === undefined) return { ok: false, error: `The price of "${name}" is not clear. Write it like 25000 or Rp 25.000.` };
  return { ok: true, value: { name, price, unit: text(i?.unit, 30) || null, note: text(i?.note, 400) || null } };
}

/** A list pasted from Excel or typed: one product a line, "name ; price ; unit ; note" (tab or ; or |). A first line with titles is skipped. */
export function parseProductList(raw: string): { items: ProductInput[]; problems: string[] } {
  const items = new Map<string, ProductInput>(); const problems: string[] = [];
  raw.replace(/\r/g, '').split('\n').forEach((line, n) => {
    if (!line.trim()) return;
    const c = line.split(line.includes('\t') ? '\t' : line.includes(';') ? ';' : '|').map((x) => x.trim());
    if (n === 0 && /^(nama|name|produk|product)/i.test(c[0]) && !/\d/.test(c[1] ?? '')) return;
    const r = cleanProduct({ name: c[0], price: c[1], unit: c[2], note: c.slice(3).join(' ') });
    if (r.ok) items.set(r.value.name.toLowerCase(), r.value); else problems.push(`Line ${n + 1}: ${r.error}`);
  });
  return { items: [...items.values()], problems };
}

export const priceText = (p: number | null) => (p === null ? 'harga belum diisi (cek ke tim)' : `Rp${p.toLocaleString('id-ID')}`);
const line = (p: Product) => `- ${p.name}: ${priceText(p.price)}${p.unit && p.price !== null ? ` per ${p.unit}` : ''}${p.note ? `. ${p.note}` : ''}`;

const STOP = new Set('yang dan atau untuk dengan dari ada apa apakah berapa harga harganya kak kakak saya mau tanya nya itu ini yg brp berapaan bisa gak tidak the halo hai min admin beli pesan order'.split(' '));
const words = (t: string) => t.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, ' ').split(' ').filter((w) => w.length > 1 && !STOP.has(w));

/** The products that fit the question best: a word in the name counts more than one in the note; a longer word also matches as a part ("kopi" in "kopiko"). */
export function findProducts(list: Product[], query: string, top = TOP_MATCHES): Product[] {
  const q = [...new Set(words(query))];
  if (!q.length) return [];
  return list.map((p) => {
    const name = words(p.name); const note = words(p.note ?? '');
    let s = 0;
    for (const w of q) {
      if (name.includes(w)) s += 5; else if (w.length > 3 && name.some((x) => x.startsWith(w) || (x.length > 3 && w.startsWith(x)))) s += 3;
      if (note.includes(w)) s += 1;
    }
    return { p, s };
  }).filter((x) => x.s > 0).sort((a, b) => b.s - a.s || a.p.name.localeCompare(b.p.name)).slice(0, top).map((x) => x.p);
}

/** The text Fefe reads: the whole list when it is short, else only what fits the question (and a clear note that there is more). */
export function productBlock(all: Product[], query: string): string {
  const list = all.filter((p) => p.active);
  if (!list.length) return '';
  const head = 'PRODUK DAN HARGA (daftar resmi; kalau berbeda dengan teks lain, daftar ini yang benar)';
  const full = list.map(line).join('\n');
  if (full.length <= FULL_LIST_CHARS) return `${head}\n${full}`;
  const hit = findProducts(list, query);
  const more = `Daftar lengkap berisi ${list.length} produk; di atas hanya yang cocok dengan pertanyaan. Kalau produk yang ditanya tidak ada di atas, JANGAN bilang tidak ada: tanyakan nama produk yang lebih jelas, atau bilang dicek dulu dengan tim.`;
  return `${head}\n${hit.length ? hit.map(line).join('\n') : '(belum ada yang cocok dengan pertanyaan ini)'}\n${more}`;
}
