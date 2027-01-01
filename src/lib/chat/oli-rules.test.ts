import { describe, it, expect } from 'vitest';
import { lastDays, mayOpenTab, OLI_ROLES, recipientNames, sendTab, titleOf, validCursor, validDay, weekSummary } from './oli-rules';

describe('who sees what', () => {
  it('a salesperson has no Oli pages', () => expect(OLI_ROLES).not.toContain('sales'));
  it('team reports and direct messages are for the BOD only', () => {
    expect(mayOpenTab('team', false)).toBe(false);
    expect(mayOpenTab('direct', false)).toBe(false);
    expect(mayOpenTab('team', true)).toBe(true);
    expect(mayOpenTab('session', false)).toBe(true);
  });
  it('an unknown tab is the session tab, never a BOD one', () => { expect(sendTab('x')).toBe('session'); expect(sendTab(null)).toBe('session'); expect(sendTab('team')).toBe('team'); });
});

describe('input from the URL', () => {
  it('dates', () => { expect(validDay('2026-12-21')).toBe('2026-12-21'); expect(validDay('2026-02-31')).toBeNull(); expect(validDay('x')).toBeNull(); });
  it('cursor', () => { expect(validCursor('2026-12-30T10:48:31.7+00:00')).toBeTruthy(); expect(validCursor('nope')).toBeNull(); expect(validCursor(null)).toBeNull(); });
});

describe('titleOf', () => {
  it('uses only the first line, so a signed link is never shown', () => {
    const t = titleOf('*Weekly Report*\nProOne: https://erp.test/file?sig=abc');
    expect(t).toBe('Weekly Report');
  });
  it('is empty without text', () => expect(titleOf(null)).toBe(''));
});

describe('recipientNames', () => {
  const names = new Map([['120363', 'Toko A x Prof'], ['6281111', 'Nico']]);
  it('names groups and people, and never shows a whole unknown number', () => {
    expect(recipientNames(['120363@g.us', '6281111', '6289998765', '999@g.us'], names)).toEqual(['Toko A x Prof', 'Nico', 'Number ending 8765', 'Unnamed group']);
  });
  it('nothing when the list is not a list', () => expect(recipientNames(null, names)).toEqual([]));
});

describe('weekSummary', () => {
  const row = (id: string, status: string, group_id: string | null = 'g') => ({ id, store_label: id, client_name: null, group_id, status, detail: null });
  it('counts, and lists the work in order: failed, no group, waiting', () => {
    const s = weekSummary([row('a', 'sent'), row('b', 'draft'), row('c', 'draft', null), row('d', 'failed'), row('e', 'skipped'), row('f', 'sending')]);
    expect(s).toMatchObject({ total: 6, sent: 1, waiting: 3, failed: 1, skipped: 1 });
    expect(s.attention.map((x) => [x.store, x.why])).toEqual([['d', 'failed'], ['c', 'no_group'], ['b', 'waiting']]);
  });
});

it('lastDays crosses the year, oldest first', () => expect(lastDays('2027-01-01', 3)).toEqual(['2026-12-30', '2026-12-31', '2027-01-01']));
