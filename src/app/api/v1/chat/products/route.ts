import { chatRoute } from '@/lib/chat/http';
import { importProducts, listProducts, saveProduct } from '@/lib/chat/products';
import { BIBLE_EDITORS } from '@/lib/chat/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET /api/v1/chat/products: the company's products and prices. */
export const GET = chatRoute(async ({ me }) => ({ products: await listProducts(me.workspaceId) }), { client: true });
/** POST /api/v1/chat/products { name, price, unit, note } adds one; { list } adds or updates a pasted list. */
export const POST = chatRoute(({ me, body }) => (typeof body?.list === 'string' ? importProducts(me.workspaceId, body.list, me.name) : saveProduct(me.workspaceId, null, body, me.name)), { needsBody: true, roles: BIBLE_EDITORS, client: true });
