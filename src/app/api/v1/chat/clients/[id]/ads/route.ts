import { chatRoute } from '@/lib/chat/http';
import { connectAds, disconnectAds } from '@/lib/chat/ads-link';
import { CLIENT_MANAGERS } from '@/lib/chat/clients-rules';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** POST /api/v1/chat/clients/<id>/ads { key }: which client in Digital Ads is this? { key, confirmId }: connect it. The key is stored encrypted, never returned. */
export const POST = chatRoute(({ id, body }) => connectAds(id, body), { needsBody: true, roles: CLIENT_MANAGERS });
/** DELETE: disconnect. What Digital Ads already has stays there. */
export const DELETE = chatRoute(({ id }) => disconnectAds(id), { roles: CLIENT_MANAGERS });
