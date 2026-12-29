import { describe, it, expect } from 'vitest';
import { sendToExtras } from './weekly-extra';

describe('extra people for a weekly report', () => {
  it('nobody extra: nothing is said', async () => {
    expect(await sendToExtras([], async () => ({ ok: true, detail: 'ok' }))).toBe('');
  });
  it('each one gets it, and the line says so', async () => {
    const sent: string[] = [];
    const line = await sendToExtras([{ phone: '6281113205175', name: 'Osmar' }, { phone: '6281200000000', name: null }], async (p) => { sent.push(p); return { ok: true, detail: 'ok' }; });
    expect(sent).toEqual(['6281113205175', '6281200000000']);
    expect(line).toBe('Also to Osmar: sent, 6281200000000: sent.');
  });
  it('one failing, or throwing, does not stop the next', async () => {
    const line = await sendToExtras([{ phone: '1', name: 'A' }, { phone: '2', name: 'B' }, { phone: '3', name: 'C' }], async (p) => {
      if (p === '1') return { ok: false, detail: 'number not on WhatsApp' };
      if (p === '2') throw new Error('network down');
      return { ok: true, detail: 'ok' };
    });
    expect(line).toContain('A: FAILED (number not on WhatsApp)');
    expect(line).toContain('B: FAILED (network down)');
    expect(line).toContain('C: sent');
  });
});
