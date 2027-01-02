import { describe, it, expect } from 'vitest';
import { cleanClient, cleanClientUser, clientCodeIn, clientSettings, loginKey, loginMessage, makeCode, mayLink, routeExpiry, sharedLink } from './clients-rules';

describe('the code in a shared link', () => {
  it('is found in the message the link writes, in any case', () => {
    const link = sharedLink('628111', 'Kopi Senja & Co', 'KOPI1234');
    expect(clientCodeIn(new URL(link).searchParams.get('text'))).toBe('KOPI1234');
    expect(clientCodeIn('halo #kopi1234, ada promo?')).toBe('KOPI1234');
  });
  it('is not seen in ordinary text', () => {
    for (const t of ['', null, 'harga berapa?', 'order#12345', '#ab', 'KOPI1234']) expect(clientCodeIn(t)).toBeNull();
  });
  it('made from any name is a valid code and never the reserved one', () => {
    for (const n of ['Kopi Senja', '88', 'Prof', 'É']) expect(makeCode(n)).toMatch(/^[A-Z]{1,6}\d{4}$/);
  });
  it('keeps our own team with a client only briefly', () => {
    const now = new Date('2027-01-02T00:00:00Z');
    expect(routeExpiry(now, true).getTime() - now.getTime()).toBe(30 * 60_000);
    expect(routeExpiry(now, false).toISOString()).toBe('2027-02-01T00:00:00.000Z');
  });
});

describe('the client list', () => {
  it('needs a number only for a client with an own number', () => {
    expect(cleanClient({ name: ' Kopi  Senja ' })).toEqual({ ok: true, name: 'Kopi Senja', mode: 'shared', phone: null });
    expect(cleanClient({ name: 'Kopi', mode: 'own' }).ok).toBe(false);
    expect(cleanClient({ name: 'Kopi', mode: 'own', phone: '0812 3456 7890' })).toMatchObject({ phone: '6281234567890' });
  });
  it('takes plain addresses only', () => {
    expect(cleanClientUser({ name: 'Ani', email: ' Ani@Kopi.co.id ', phone: '081234567890' })).toEqual({ ok: true, name: 'Ani', email: 'ani@kopi.co.id', phone: '6281234567890' });
    for (const email of ['%@gmail.com', 'a,b@x.com', 'x', 'a@b', '"a"@x.com']) expect(cleanClientUser({ name: 'A', email, phone: '081234567890' }).ok).toBe(false);
  });
  it('lets a client change only their own settings', () => {
    expect(clientSettings({ enabled: true, knowledge: 'x', stage_auto: true, media_enabled: true, social_script: 'y', deck_url: 'z' })).toEqual({ enabled: true, knowledge: 'x' });
  });
});

describe('sign-in', () => {
  it('reads an email or a number', () => {
    expect(loginKey(' Ani@Kopi.ID ')).toEqual({ by: 'email', value: 'ani@kopi.id' });
    expect(loginKey('0812-3456-7890')).toEqual({ by: 'phone', value: '6281234567890' });
    for (const x of ['', 'ani', null, {}]) expect(loginKey(x)).toBeNull();
  });
  it('limits links to one a minute and ten a day', () => {
    const now = new Date('2027-01-02T10:00:00Z');
    expect(mayLink({ last_link_at: null, links_day: null, links_count: 0 }, now)).toBe(true);
    expect(mayLink({ last_link_at: '2027-01-02T09:59:30Z', links_day: '2027-01-02', links_count: 1 }, now)).toBe(false);
    expect(mayLink({ last_link_at: '2027-01-02T09:00:00Z', links_day: '2027-01-02', links_count: 10 }, now)).toBe(false);
    expect(mayLink({ last_link_at: '2027-01-01T09:00:00Z', links_day: '2027-01-01', links_count: 10 }, now)).toBe(true);
  });
  it('the key stands after the #, so opening a preview never sends it', () => {
    const url = /https:\S+/.exec(loginMessage('Ani', 'Kopi', 'https://chat.test/masuk/buka#abc'))![0];
    expect(new URL(url).pathname + new URL(url).search).toBe('/masuk/buka');
  });
});
