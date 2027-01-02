import { createAdminClient } from '@/lib/api/supabase-admin';
import { forget, memo } from './cache';
import { cleanProduct, MAX_PRODUCTS, parseProductList, productBlock, type Product } from './products-rules';

/** The products and prices of a company (server only). Fefe reads them for every question. */
type Fail = { ok: false; status: number; error: string };
const fail = (status: number, error: string): Fail => ({ ok: false, status, error });
const COLS = 'id, name, price, unit, note, active, updated_at';

export async function listProducts(ws: string): Promise<Product[]> {
  const out: Product[] = [];
  for (let from = 0; from < MAX_PRODUCTS; from += 1000) {
    const { data, error } = await createAdminClient().from('chat_products').select(COLS).eq('workspace_id', ws).order('name').order('id').range(from, from + 999);
    if (error) throw new Error(error.message);
    out.push(...((data || []) as Product[]));
    if ((data || []).length < 1000) break;
  }
  return out;
}

/** What Fefe reads for one question. Kept for 30 seconds, dropped on every change. */
export async function productsFor(ws: string, query: string): Promise<string> {
  return productBlock(await memo(`products:${ws}`, 30_000, () => listProducts(ws)), query);
}

export async function saveProduct(ws: string, id: string | null, input: any, by: string): Promise<{ ok: true } | Fail> {
  const c = cleanProduct(input);
  if (!c.ok) return fail(400, c.error);
  const db = createAdminClient();
  const row = { ...c.value, active: input?.active !== false, updated_by: by, updated_at: new Date().toISOString() };
  if (!id) { const { count } = await db.from('chat_products').select('id', { count: 'exact', head: true }).eq('workspace_id', ws); if ((count ?? 0) >= MAX_PRODUCTS) return fail(409, `The list is full (${MAX_PRODUCTS} products).`); }
  const { data, error } = id
    ? await db.from('chat_products').update(row).eq('id', id).eq('workspace_id', ws).select('id').maybeSingle()
    : await db.from('chat_products').insert({ workspace_id: ws, ...row }).select('id').maybeSingle();
  if (error) return error.code === '23505' ? fail(409, `"${c.value.name}" is already in the list.`) : fail(500, 'The product could not be saved.');
  forget(`products:${ws}`);
  return data ? { ok: true } : fail(404, 'Product not found.');
}

/** A pasted list: a product that exists already (same name) gets the new price; the others are added. Nothing is removed. */
export async function importProducts(ws: string, raw: unknown, by: string): Promise<{ ok: true; added: number; updated: number; problems: string[] } | Fail> {
  const { items, problems } = parseProductList(String(raw ?? '').slice(0, 400_000));
  if (!items.length) return fail(400, problems[0] ?? 'Paste at least one product.');
  const db = createAdminClient();
  const idOf = new Map((await listProducts(ws)).map((p) => [p.name.toLowerCase(), p.id]));
  const now = new Date().toISOString();
  const row = (i: (typeof items)[number]) => ({ workspace_id: ws, ...i, active: true, updated_by: by, updated_at: now });
  const fresh = items.filter((i) => !idOf.has(i.name.toLowerCase())); const old = items.filter((i) => idOf.has(i.name.toLowerCase()));
  if (idOf.size + fresh.length > MAX_PRODUCTS) return fail(409, `That would be more than ${MAX_PRODUCTS} products.`);
  try {
    for (let n = 0; n < old.length; n += 500) { const { error } = await db.from('chat_products').upsert(old.slice(n, n + 500).map((i) => ({ id: idOf.get(i.name.toLowerCase()), ...row(i) })), { onConflict: 'id' }); if (error) throw error; }
    for (let n = 0; n < fresh.length; n += 500) { const { error } = await db.from('chat_products').insert(fresh.slice(n, n + 500).map(row)); if (error) throw error; }
  } catch (e) { console.error('product import failed', e); return fail(500, 'The list could not be saved completely. Check it and paste it again.'); } finally { forget(`products:${ws}`); }
  return { ok: true, added: fresh.length, updated: old.length, problems: problems.slice(0, 20) };
}

export async function deleteProduct(ws: string, id: string): Promise<{ ok: true } | Fail> {
  const { data, error } = await createAdminClient().from('chat_products').delete().eq('id', id).eq('workspace_id', ws).select('id').maybeSingle();
  if (error) return fail(500, 'The product could not be deleted.');
  forget(`products:${ws}`);
  return data ? { ok: true } : fail(404, 'Product not found.');
}
