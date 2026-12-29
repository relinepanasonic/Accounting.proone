/**
 * Extra people for a store's weekly report (a client's PIC on a personal number). They get the same report right after the client's group did.
 * One failing never stops the others and never changes the report's status: it is only written in the detail line. Pure: the sending is passed in.
 */
export interface ExtraPhone { phone: string; name: string | null }

export async function sendToExtras(extras: ExtraPhone[], send: (phone: string) => Promise<{ ok: boolean; detail: string }>): Promise<string> {
  if (!extras.length) return '';
  const parts: string[] = [];
  for (const e of extras) {
    const r = await send(e.phone).catch((err: any) => ({ ok: false, detail: String(err?.message || err) }));
    parts.push(`${e.name || e.phone}: ${r.ok ? 'sent' : `FAILED (${r.detail.slice(0, 80)})`}`);
  }
  return `Also to ${parts.join(', ')}.`;
}
