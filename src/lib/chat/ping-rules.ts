/**
 * The ping test: Oli sends Fefe a short message, and it must come back to us through Fefe's webhook. It catches what the Fonnte status cannot: a number that says
 * "connected" while messages do not arrive. Every 2 hours from 07:00 to 21:00 WIB; not arrived after 10 minutes: send once more; again not: failed. Pure.
 */
export const PING_HOURS = [7, 9, 11, 13, 15, 17, 19, 21];
export const WAIT_MINUTES = 10;

export interface PingState { slot?: string; code?: string; sentAt?: string; tries?: number; failed?: boolean; sendError?: string | null }
export interface PingSeen { code?: string; at?: string }

const MARK = /Tes koneksi otomatis \[ping ([0-9a-f]{8})\]/;
export const pingText = (code: string) => `Tes koneksi otomatis [ping ${code}]`;
/** The code of a ping message, or null. Fonnte may add its own footer after the text. */
export const pingCodeOf = (body: string | null | undefined): string | null => MARK.exec(String(body ?? ''))?.[1] ?? null;

/** "2026-12-04T09" in Jakarta, when that hour has a ping. */
export function slotOf(now: Date): string | null {
  const j = new Date(now.getTime() + 7 * 3600000);
  return PING_HOURS.includes(j.getUTCHours()) ? j.toISOString().slice(0, 13) : null;
}

export const arrived = (s: PingState, seen: PingSeen | null | undefined) => !!s.code && seen?.code === s.code;
/** Did the last finished test fail, with nothing arriving since? */
export const pingFailing = (s: PingState | null | undefined, seen: PingSeen | null | undefined) => !!s?.failed && !arrived(s, seen);

export type PingStep = { do: 'new' } | { do: 'retry' } | { do: 'fail' } | { do: 'pass' } | { do: 'nothing' };

export function pingStep(now: Date, s: PingState, seen: PingSeen | null | undefined): PingStep {
  if (arrived(s, seen) && (s.failed || (s.tries ?? 0) > 0)) return { do: 'pass' };
  const slot = slotOf(now);
  if (slot && slot !== s.slot) return { do: 'new' };
  const tries = s.tries ?? 0;
  if (!tries || !s.sentAt || now.getTime() - new Date(s.sentAt).getTime() < WAIT_MINUTES * 60000) return { do: 'nothing' };
  return tries === 1 ? { do: 'retry' } : { do: 'fail' };
}
