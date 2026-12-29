'use client';

import React, { useMemo, useState, useTransition } from 'react';
import { sendFromOli } from '@/app/actions/wa';

export interface PickReport { id: string; store: string; from: string; to: string; status: string }
export interface Preview { phone: string; name: string | null }

const card = 'rounded-xl border border-[#d4af37]/15 bg-[#0e0f14]/70 p-4';
const h2 = 'text-xs font-extrabold uppercase tracking-wider text-[#f5d77f]';
const btn = 'rounded-md border border-[#d4af37]/40 bg-[#d4af37]/15 px-3 py-1.5 text-xs font-bold text-[#f5d77f] disabled:opacity-40';
const input = 'w-full rounded-md border border-zinc-800 bg-[#0e0f14] px-2.5 py-1.5 text-xs text-zinc-200 focus:border-[#d4af37]/50 focus:outline-none';

/** HRD > WA Control > Send from Oli: a message and weekly client reports to one person. A preview goes to a team number first. */
export function SendFromOliPanel({ reports, previews, tokenSet }: { reports: PickReport[]; previews: Preview[]; tokenSet: boolean }) {
  const [pending, run] = useTransition();
  const weeks = useMemo(() => [...new Set(reports.map((r) => r.from))].sort().reverse(), [reports]);
  const [phone, setPhone] = useState('');
  const [message, setMessage] = useState('');
  const [week, setWeek] = useState(weeks[0] || '');
  const [picked, setPicked] = useState<string[]>([]);
  const [previewPhone, setPreviewPhone] = useState(previews[0]?.phone || '');
  const [out, setOut] = useState<{ text: string; ok: boolean; lines?: string[] } | null>(null);

  const ofWeek = reports.filter((r) => r.from === week);
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const chosen = picked.filter((id) => ofWeek.some((r) => r.id === id));
  const ready = !!phone.trim() && (!!message.trim() || chosen.length > 0);

  const go = (preview: boolean) => {
    const who = preview ? `a PREVIEW to ${previews.find((p) => p.phone === previewPhone)?.name || previewPhone}` : phone;
    const what = [message.trim() ? 'the message' : '', chosen.length ? `${chosen.length} weekly report(s)` : ''].filter(Boolean).join(' and ');
    if (!confirm(`Oli sends ${what} as ${who}. Go on?`)) return;
    run(async () => {
      setOut({ text: 'Sending... (reports take a few seconds each)', ok: true });
      const r: any = await sendFromOli(phone, message, chosen, preview ? previewPhone : null);
      if (r?.error) setOut({ text: `Problem: ${r.error}`, ok: false });
      else setOut({ text: r.ok ? (preview ? 'The preview was sent. Check it on WhatsApp, then press "Send for real".' : 'Sent.') : 'Some parts did not go out:', ok: !!r.ok, lines: (r.steps || []).map((s: any) => `${s.ok ? 'OK' : 'FAILED'} · ${s.what}: ${s.detail}`) });
    });
  };

  return (
    <div className="space-y-6">
      {!tokenSet && <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-200">The sending number is not connected: <code>FONNTE_TOKEN</code> is missing on the server.</div>}
      <section className={card}>
        <h2 className={`${h2} mb-3`}>Send from Oli to a person</h2>
        <div className="grid gap-3 md:grid-cols-2">
          <label className="space-y-1 text-[11px] text-zinc-400">WhatsApp number
            <input className={input} value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="0812... or 62812..." inputMode="tel" />
          </label>
          <label className="space-y-1 text-[11px] text-zinc-400">Preview goes first to
            <select className={input} value={previewPhone} onChange={(e) => setPreviewPhone(e.target.value)}>
              {previews.map((p) => <option key={p.phone} value={p.phone}>{p.name || p.phone}</option>)}
            </select>
          </label>
        </div>
        <label className="mt-3 block space-y-1 text-[11px] text-zinc-400">Message (optional when you tick reports)
          <textarea className={`${input} h-32`} value={message} onChange={(e) => setMessage(e.target.value)} maxLength={1500} />
        </label>

        <div className="mt-3 text-[11px] text-zinc-400">Weekly client reports to go with it
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <select className={`${input} w-auto`} value={week} onChange={(e) => setWeek(e.target.value)}>
              {weeks.map((w) => <option key={w} value={w}>Week of {w}</option>)}
            </select>
            {ofWeek.length > 0 && <button type="button" className="text-[10px] font-bold uppercase text-zinc-400 hover:text-[#f5d77f]" onClick={() => setPicked((p) => [...new Set([...p, ...ofWeek.map((r) => r.id)])])}>Tick all</button>}
            {chosen.length > 0 && <button type="button" className="text-[10px] font-bold uppercase text-zinc-400 hover:text-[#f5d77f]" onClick={() => setPicked([])}>Clear</button>}
          </div>
          <div className="mt-2 grid gap-1 md:grid-cols-2">
            {ofWeek.map((r) => (
              <label key={r.id} className="flex items-center gap-2 rounded border border-zinc-800 px-2 py-1 text-xs text-zinc-200">
                <input type="checkbox" checked={picked.includes(r.id)} onChange={() => toggle(r.id)} />
                <span className="truncate">{r.store}</span><span className="ml-auto text-[10px] text-zinc-500">{r.status}</span>
              </label>
            ))}
            {!ofWeek.length && <span className="text-zinc-500">No saved weekly reports for this week.</span>}
          </div>
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          <button className={btn} disabled={pending || !tokenSet || !ready || !previewPhone} onClick={() => go(true)}>Send a preview to me first</button>
          <button className={btn} disabled={pending || !tokenSet || !ready} onClick={() => go(false)}>Send for real</button>
        </div>
        <p className="mt-2 text-[11px] text-zinc-500">The reports are drawn from the numbers saved with each weekly draft. The drafts, their group links and their sent status do not change. Every send is written to the Founder page history.</p>
        {out && (
          <div className={`mt-3 rounded-md border p-3 text-xs ${out.ok ? 'border-emerald-500/30 text-emerald-200' : 'border-red-500/40 text-red-200'}`}>
            <p>{out.text}</p>
            {out.lines?.map((l, i) => <p key={i} className="mt-1 break-words text-zinc-300">{l}</p>)}
          </div>
        )}
      </section>
    </div>
  );
}
