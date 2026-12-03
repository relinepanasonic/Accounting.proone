import { chatRoute } from '@/lib/chat/http';
import { BIBLE_EDITORS } from '@/lib/chat/auth';
import { collectLessons, decideLesson, listLessons } from '@/lib/chat/lessons';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** GET /api/v1/chat/lessons: what waits for approval and what Fefe already learned. POST { action: 'collect' } or { id, action: 'approve'|'reject', question, answer }. */
export const GET = chatRoute(async ({ me }) => listLessons(me.workspaceId), { roles: BIBLE_EDITORS });
export const POST = chatRoute(async ({ me, body }) => (body?.action === 'collect' ? await collectLessons(me.workspaceId) : await decideLesson(me.workspaceId, body, me.name)), { needsBody: true, roles: BIBLE_EDITORS });
