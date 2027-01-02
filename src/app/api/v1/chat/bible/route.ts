import { chatRoute } from '@/lib/chat/http';
import { clientSettings } from '@/lib/chat/clients-rules';
import { BIBLE_EDITORS } from '@/lib/chat/auth';
import * as bible from '@/lib/chat/bible';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET /api/v1/chat/bible: the AI Kamus documents, their history (without their text), the bot's settings, and whether this person may change them. */
export const GET = chatRoute(async ({ me }) => ({
  docs: await bible.listDocs(me.workspaceId),
  log: await bible.listLog(me.workspaceId),
  settings: me.role === 'client' ? clientSettings(await bible.getSettings(me.workspaceId)) : await bible.getSettings(me.workspaceId),
  canEdit: me.role === 'client' || (BIBLE_EDITORS as readonly string[]).includes(me.role),
}), { client: true });
