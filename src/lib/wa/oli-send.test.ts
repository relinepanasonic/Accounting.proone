import { describe, it, expect } from 'vitest';
import { checkOliInput, cleanPhone, runOliSend, previewMark, type OliDeps } from './oli-send';

const reports = [{ id: 'a', store: 'Reline - Multi - Tangerang', caption: 'Laporan A' }, { id: 'b', store: 'Reline - One Stop - Sunter', caption: 'Laporan B' }];
function fake(over: Partial<{ text: boolean; rep: (id: string) => boolean }> = {}) {
  const log: string[] = [];
  const deps: OliDeps = {
    sendText: async (p, t) => { log.push(`text ${p}: ${t}`); return over.text === false ? { ok: false, detail: 'number not on WhatsApp' } : { ok: true, detail: 'ok' }; },
    sendReport: async (p, r, c) => { log.push(`report ${p}: ${r.id}: ${c}`); return (over.rep ? over.rep(r.id) : true) ? { ok: true, detail: 'ok' } : { ok: false, detail: 'file refused' }; },
  };
  return { deps, log };
}

describe('the number', () => {
  it('any usual way of writing an Indonesian number', () => {
    for (const p of ['6281113205175', '081113205175', '+62 811-1320-5175', '81113205175']) expect(cleanPhone(p)).toBe('6281113205175');
  });
  it('and what is not a number', () => {
    for (const p of ['', 'abc', '12345', '+1 202 555 0100', '62812']) expect(cleanPhone(p)).toBeNull();
  });
});

describe('what the form sent', () => {
  it('needs a message or a report', () => {
    expect(checkOliInput({ phone: '0811 1320 5175', message: '  ', reportIds: [] })).toMatchObject({ ok: false });
    expect(checkOliInput({ phone: '0811 1320 5175', message: 'Halo', reportIds: [] })).toMatchObject({ ok: true, phone: '6281113205175' });
    expect(checkOliInput({ phone: '0811 1320 5175', message: '', reportIds: ['a', 'a', 'b'] })).toMatchObject({ ok: true, reportIds: ['a', 'b'] });
  });
  it('a wrong number, a too long message, too many reports, a bad preview number', () => {
    expect(checkOliInput({ phone: '123', message: 'Halo', reportIds: [] })).toMatchObject({ ok: false });
    expect(checkOliInput({ phone: '0811 1320 5175', message: 'x'.repeat(1501), reportIds: [] })).toMatchObject({ ok: false });
    expect(checkOliInput({ phone: '0811 1320 5175', message: '', reportIds: Array.from({ length: 11 }, (_, i) => `r${i}`) })).toMatchObject({ ok: false });
    expect(checkOliInput({ phone: '0811 1320 5175', message: 'Halo', reportIds: [], previewPhone: 'zzz' })).toMatchObject({ ok: false });
  });
});

describe('sending', () => {
  it('the message first, then each report, to the person', async () => {
    const { deps, log } = fake();
    const r = await runOliSend(deps, { to: '6281113205175', message: 'Halo Pak Osmar', reports });
    expect(r.ok).toBe(true);
    expect(log).toEqual(['text 6281113205175: Halo Pak Osmar', 'report 6281113205175: a: Laporan A', 'report 6281113205175: b: Laporan B']);
  });
  it('a preview goes to the team number and says who it is for', async () => {
    const { deps, log } = fake();
    await runOliSend(deps, { to: '6281100000000', previewFor: '6281113205175', message: 'Halo Pak Osmar', reports: [reports[0]] });
    expect(log[0]).toContain('text 6281100000000');
    expect(log[0]).toContain(previewMark('6281113205175'));
    expect(log[1]).toBe('report 6281100000000: a: [PREVIEW] Laporan A');
  });
  it('a refused message stops everything', async () => {
    const { deps, log } = fake({ text: false });
    const r = await runOliSend(deps, { to: '6281113205175', message: 'Halo', reports });
    expect(r.ok).toBe(false); expect(log).toHaveLength(1);
  });
  it('a refused report does not stop the others, and is named', async () => {
    const { deps, log } = fake({ rep: (id) => id !== 'a' });
    const r = await runOliSend(deps, { to: '6281113205175', message: '', reports });
    expect(r.ok).toBe(false); expect(log).toHaveLength(2);
    expect(r.steps.map((s) => `${s.what}=${s.ok}`)).toEqual(['Reline - Multi - Tangerang=false', 'Reline - One Stop - Sunter=true']);
  });
  it('a send that throws is a failed step, not a crash', async () => {
    const deps: OliDeps = { sendText: async () => { throw new Error('network down'); }, sendReport: async () => ({ ok: true, detail: 'ok' }) };
    const r = await runOliSend(deps, { to: '6281113205175', message: 'Halo', reports });
    expect(r.ok).toBe(false); expect(r.steps[0].detail).toContain('network down');
  });
});
