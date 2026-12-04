import { describe, it, expect } from 'vitest';
import { pingCodeOf, pingFailing, pingStep, pingText, slotOf } from './ping-rules';
import { healthOf } from './health-rules';

const at = (s: string) => new Date(s);

describe('ping message', () => {
  it('is recognised, also with a footer', () => {
    expect(pingCodeOf(pingText('0a1b2c3d'))).toBe('0a1b2c3d');
    expect(pingCodeOf(`${pingText('0a1b2c3d')}\n\n> Sent via fonnte.com`)).toBe('0a1b2c3d');
  });
  it('a normal chat is not a ping', () => expect(pingCodeOf('tes koneksi kak, ping dong')).toBeNull());
});

describe('when the test runs', () => {
  const nine = at('2026-11-23T02:00:00Z');                                    // 09:00 WIB
  it('has a slot every 2 hours from 07:00 to 21:00 WIB', () => {
    expect(slotOf(nine)).toBe('2026-11-23T09');
    expect(slotOf(at('2026-11-23T03:00:00Z'))).toBeNull();                     // 10:00
    expect(slotOf(at('2026-11-23T16:00:00Z'))).toBeNull();                     // 23:00
  });
  it('sends one new ping per slot', () => {
    expect(pingStep(nine, {}, null)).toEqual({ do: 'new' });
    expect(pingStep(nine, { slot: '2026-11-23T09', code: 'a', sentAt: nine.toISOString(), tries: 1 }, null)).toEqual({ do: 'nothing' });
  });
  const sent = { slot: '2026-11-23T09', code: 'a', sentAt: '2026-11-23T02:00:00Z', tries: 1 };
  const later = at('2026-11-23T02:10:00Z');
  it('retries once after 10 minutes, then fails', () => {
    expect(pingStep(later, sent, null)).toEqual({ do: 'retry' });
    expect(pingStep(later, { ...sent, tries: 2 }, null)).toEqual({ do: 'fail' });
  });
  it('passes when it arrived', () => expect(pingStep(later, sent, { code: 'a' })).toEqual({ do: 'pass' }));
  it('stays failing until a ping arrives', () => {
    expect(pingFailing({ code: 'b', failed: true }, { code: 'a' })).toBe(true);
    expect(pingFailing({ code: 'b', failed: true }, { code: 'b' })).toBe(false);
  });
});

describe('health with the ping test', () => {
  const now = at('2026-11-23T05:00:00Z');
  const base = { now, lastIncomingAt: '2026-11-23T04:00:00Z', deviceStatus: 'connect' };
  it('a failed ping is a problem even when Fonnte says connected', () => expect(healthOf({ ...base, pingFailed: true })).toMatchObject({ ok: false, reason: 'ping' }));
  it('a disconnected device is told as disconnected first', () => expect(healthOf({ ...base, deviceStatus: 'disconnect', pingFailed: true }).reason).toBe('disconnected'));
  it('Oli that cannot send the test is a problem', () => expect(healthOf({ ...base, role: 'admin', sendError: 'quota' })).toMatchObject({ ok: false, reason: 'send' }));
});
