import { makeLimiter } from '@/lib/chat/web-chat-rules';

/** Only our own website may call these from a browser. Set FEFE_WEB_ORIGINS (comma separated) when the domain changes. */
const ORIGINS = (process.env.FEFE_WEB_ORIGINS || 'https://professoronline.id,https://www.professoronline.id,https://profesoronline.id,https://www.profesoronline.id,https://profesoronline-web.vercel.app')
  .split(',').map((s) => s.trim()).filter(Boolean);

export const allowedOrigin = (req: Request) => ORIGINS.includes(req.headers.get('origin') || '');

export function reply(req: Request, body: unknown, status = 200) {
  const origin = req.headers.get('origin') || '';
  const headers: Record<string, string> = { 'Cache-Control': 'no-store', Vary: 'Origin' };
  if (ORIGINS.includes(origin)) Object.assign(headers, { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' });
  return status === 204 ? new Response(null, { status, headers }) : Response.json(body, { status, headers });
}

export const ipOf = (req: Request) => (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'unknown';

export async function readJson(req: Request): Promise<any | null> {
  const text = await req.text();
  if (text.length > 16000) return null;
  try { return JSON.parse(text); } catch { return null; }
}

export const chatPerMinute = makeLimiter(6, 60000);
export const chatPerDay = makeLimiter(40, 86400000);
export const chatAll = makeLimiter(800, 86400000);
export const leadPerDay = makeLimiter(3, 86400000);
