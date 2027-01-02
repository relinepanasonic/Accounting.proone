import { chatRoute } from '@/lib/chat/http';
import { deleteProduct, saveProduct } from '@/lib/chat/products';
import { BIBLE_EDITORS } from '@/lib/chat/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** POST /api/v1/chat/products/<id> { name, price, unit, note, active } */
export const POST = chatRoute(({ me, id, body }) => saveProduct(me.workspaceId, id, body, me.name), { needsBody: true, roles: BIBLE_EDITORS, client: true });
/** DELETE /api/v1/chat/products/<id> */
export const DELETE = chatRoute(({ me, id }) => deleteProduct(me.workspaceId, id), { roles: BIBLE_EDITORS, client: true });
