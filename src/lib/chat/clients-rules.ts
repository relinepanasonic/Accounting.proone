import { normalizePhone } from './sales-team';

/** The rules of the client list and of Fefe's shared number. Pure. */

export type NumberMode = 'shared' | 'own';
/** Who manages clients (and may open a client's dashboard): the BOD and the admins. Never salespeople, never a client. */
export const CLIENT_MANAGERS = ['founder', 'superadmin', 'admin'] as const;

/** "#KOPI2024" anywhere in a message: the code in the client's WhatsApp link. */
export function clientCodeIn(text: string | null | undefined): string | null {
  const m = /(?:^|[^A-Za-z0-9])#([A-Za-z0-9]{4,12})(?![A-Za-z0-9])/.exec(String(text ?? ''));
  return m ? m[1].toUpperCase() : null;
}
/** Write "#PROF" to leave a client's chat and talk to Prof Toko Online again (handy when our own team tries a client's link). */
export const HOME_CODE = 'PROF';
/** How long a person stays with a client after their last message with no new code. Our own team: short, or their lead commands would go to the client. */
export const routeExpiry = (now: Date, isTeam: boolean) => new Date(now.getTime() + (isTeam ? 30 * 60_000 : 30 * 86_400_000));

/** A code people can read: letters of the name plus digits, never the reserved one. */
export function makeCode(name: string, rand: () => number = Math.random): string {
  const letters = name.normalize('NFD').replace(/[^A-Za-z]/g, '').toUpperCase().slice(0, 6) || 'TOKO';
  return `${letters}${String(Math.floor(1000 + rand() * 9000))}`;
}

/** The link a client puts in ads and on their profile. The code must stay in the message, so the text says what it is. */
export const sharedLink = (fefePhone: string, name: string, code: string) => `https://wa.me/${fefePhone}?text=${encodeURIComponent(`Halo ${name}, saya mau tanya. #${code}`)}`;

type Bad = { ok: false; error: string };
export function cleanClient(i: any): { ok: true; name: string; mode: NumberMode; phone: string | null } | Bad {
  const name = String(i?.name ?? '').replace(/\s+/g, ' ').trim();
  if (name.length < 2 || name.length > 60) return { ok: false, error: 'Write the client\'s business name (2 to 60 characters).' };
  const mode: NumberMode = i?.mode === 'own' ? 'own' : 'shared';
  const phone = mode === 'own' ? normalizePhone(String(i?.phone ?? '')) : null;
  if (mode === 'own' && !phone) return { ok: false, error: 'Write the client\'s WhatsApp number, like 0812 3456 7890.' };
  return { ok: true, name, mode, phone };
}

/** One person who may sign in. Plain addresses only: no % or quotes, because addresses are also compared with patterns elsewhere. */
export function cleanClientUser(i: any): { ok: true; name: string; email: string; phone: string } | Bad {
  const name = String(i?.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
  if (!name) return { ok: false, error: 'Write the person\'s name.' };
  const email = String(i?.email ?? '').trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9._+-]*@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(email) || email.length > 120) return { ok: false, error: 'The email address looks wrong.' };
  const phone = normalizePhone(String(i?.phone ?? ''));
  if (!phone) return { ok: false, error: 'Write the WhatsApp number, like 0812 3456 7890. The sign-in link is sent there.' };
  return { ok: true, name, email, phone };
}

/** What the sign-in form received: an email address or a WhatsApp number. */
export function loginKey(raw: unknown): { by: 'email' | 'phone'; value: string } | null {
  const t = String(raw ?? '').trim().toLowerCase().slice(0, 120);
  if (t.includes('@')) return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t) ? { by: 'email', value: t } : null;
  const phone = normalizePhone(t);
  return phone ? { by: 'phone', value: phone } : null;
}

export const LINKS_PER_DAY = 10;
export const LINK_GAP_MS = 60_000;
/** A new link at most once a minute and ten times a day per person, so the form can't be used to flood someone's WhatsApp. */
export function mayLink(u: { last_link_at: string | null; links_day: string | null; links_count: number }, now: Date): boolean {
  if (u.last_link_at && now.getTime() - new Date(u.last_link_at).getTime() < LINK_GAP_MS) return false;
  return u.links_day !== now.toISOString().slice(0, 10) || u.links_count < LINKS_PER_DAY;
}

/** The key is after the # so it is never sent to a server by opening (or previewing) the link: only the button on the page uses it. */
export const loginMessage = (name: string, client: string, url: string) => [
  `Halo ${name}, ini link masuk ke dashboard ${client}:`, '', url, '',
  'Link ini khusus untuk Kakak, hanya bisa dipakai sekali. Jangan diteruskan ke orang lain. Kalau Kakak tidak memintanya, abaikan saja pesan ini.',
].join('\n');

/** The settings a client may change themselves. The rest (photos, pipeline, Instagram script, deck) belongs to our own company. */
export const CLIENT_SETTINGS = ['enabled', 'persona_name', 'company_name', 'hours_from', 'hours_to', 'max_replies', 'knowledge'] as const;
export const clientSettings = <T extends object>(patch: T): Partial<T> => Object.fromEntries(Object.entries(patch).filter(([k]) => (CLIENT_SETTINGS as readonly string[]).includes(k))) as Partial<T>;
