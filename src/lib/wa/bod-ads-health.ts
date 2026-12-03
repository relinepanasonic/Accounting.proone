import { inputByDay, money, decimal, type InputReport, type InputDay } from '@/lib/advertiser/input-series';

/**
 * "Is the advertising doing well?" for the BOD, from the advertisers' Input Log. Pure.
 * dataDay D: Biaya Iklan and Penjualan of D come from Sesi 1 of D+1; Modal Harian and Target ROAS of D from the last session of D.
 */

export const RULES = {
  redRatio: 0.8,        // ROAS under 80% of target ...
  redDays: 2,           // ... for 2 days in a row
  salesDrop: 0.4,       // sales down more than 40% vs the 7-day average while spend stayed
  lowBudget: 0.5,       // budget used under 50%
  trendDown: 0.15,      // 7-day ROAS down more than 15%
  overBudget: 1.1,      // spend more than 110% of Modal Harian
  fullBudget: 0.9,      // modal habis: 90% or more of Modal Harian spent
  stagnantDays: 3,      // the same Modal Harian and Target ROAS for 3 days or more
};

/** blue = growth chance: ROAS on target and the budget is used up, but Modal Harian / Target ROAS was not raised. */
export type Colour = 'red' | 'blue' | 'amber' | 'green' | 'grey';

export interface StoreHealth {
  client: string; store: string; advertiser: string;
  colour: Colour; reasons: string[];
  sales: number; cost: number; modal: number;
  roas: number | null; target: number | null; ratio: number | null;
  used: number | null; trend: number | null; salesVsAvg: number | null;
  /** On the report day: Modal Harian or Target ROAS was changed from the day before. null = no log yet that day. */
  acted: boolean | null;
  /** ROAS at or above target and the budget used up: the store should grow (raise Modal Harian or Target ROAS). */
  scaleReady: boolean;
  /** What was raised on the report day. */
  raised: { modal: boolean; target: boolean } | null;
  /** Days in a row with the same Modal Harian and Target ROAS (up to the report day). */
  sameDays: number;
}

export interface Totals { sales: number; cost: number; roas: number | null; target: number | null; used: number | null }
export interface AdvertiserScore { name: string; stores: number; green: number; blue: number; amber: number; red: number; grey: number; scaleReady: number; scaleTaken: number; s1: number; s2: number; s3: number; achievement: number | null; redActed: number; redTotal: number }

export interface AdsHealth {
  reportDay: string; dataDay: string;
  verdict: 'SEHAT' | 'PERLU PERHATIAN' | 'BURUK' | 'BELUM ADA DATA';
  counts: Record<Colour, number>;
  today: Totals; yesterday: Totals; week: Totals; // week = daily average of the 7 days before dataDay
  stores: StoreHealth[];
  advertisers: AdvertiserScore[];
}

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const targetOf = (v?: InputDay) => (v && v.targetWeight > 0 ? v.targetW / v.targetWeight : null);
const roasOf = (sales: number, cost: number) => (cost > 0 ? sales / cost : null);
const has = (v?: InputDay) => !!v && (v.biaya > 0 || v.penjualan > 0);

/** Sum of Modal Harian and the budget-weighted Target ROAS written in one session. */
function settingsOf(r: InputReport): { modal: number; target: number } {
  let modal = 0; let w = 0; let ww = 0;
  for (const row of [r.data_inkubasi, r.data_group, r.data_mandiri].flatMap((b) => (Array.isArray(b) ? b : []))) {
    const m = money((row as any)?.modalHarian); const t = decimal((row as any)?.targetRoas);
    modal += m;
    if (t > 0 && m > 0) { w += t * m; ww += m; }
  }
  return { modal, target: ww > 0 ? Math.round((w / ww) * 100) / 100 : 0 };
}

export interface HealthInput {
  reports: Array<InputReport & { store_label?: string | null }>;
  clientName: (clientId: string) => string;
  advertiserOf: (clientId: string, storeLabel: string) => string;
  /** Clients that churned are left out. */
  skip?: (clientId: string) => boolean;
  reportDay: string;
}

export function adsHealth(input: HealthInput): AdsHealth {
  const { reportDay } = input;
  const dataDay = addDays(reportDay, -1);
  const groups = new Map<string, { clientId: string; store: string; list: InputReport[] }>();
  for (const r of input.reports) {
    if (input.skip?.(r.client_id)) continue;
    const store = String(r.store_label || '').trim();
    const key = `${r.client_id}|${store.toLowerCase()}`;
    const g = groups.get(key) || { clientId: r.client_id, store, list: [] };
    g.list.push({ ...r, client_id: key, report_date: String(r.report_date).slice(0, 10) });
    groups.set(key, g);
  }

  type Row = StoreHealth & { days: Map<string, InputDay>; sessions: Set<number> };
  const rows: Row[] = [];
  for (const [key, g] of groups) {
    // a store with no log in the last 7 days is not running: it is left out
    if (!g.list.some((r) => r.report_date >= addDays(reportDay, -7) && r.report_date <= reportDay)) continue;
    const days = inputByDay(g.list.filter((r) => r.report_date <= reportDay)).get(key) || new Map<string, InputDay>();
    const d = days.get(dataDay);
    const sales = d?.penjualan ?? 0; const cost = d?.biaya ?? 0; const modal = d?.modal ?? 0;
    const roas = roasOf(sales, cost);
    const target = targetOf(d) ?? targetOf(days.get(addDays(dataDay, -1)));
    const ratio = roas !== null && target ? roas / target : null;
    const used = modal > 0 && has(d) ? cost / modal : null;

    const sum = (from: number, to: number) => {
      let s = 0; let c = 0; let n = 0;
      for (let i = from; i <= to; i++) { const v = days.get(addDays(dataDay, i)); if (has(v)) { s += v!.penjualan; c += v!.biaya; n++; } }
      return { s, c, n };
    };
    const now7 = sum(-6, 0); const before7 = sum(-13, -7); const prev = sum(-7, -1);
    const r1 = roasOf(now7.s, now7.c); const r0 = roasOf(before7.s, before7.c);
    const trend = r1 !== null && r0 ? (r1 - r0) / r0 : null;
    const avgSales = prev.n ? prev.s / prev.n : 0; const avgCost = prev.n ? prev.c / prev.n : 0;
    const salesVsAvg = has(d) && prev.n >= 3 && avgSales > 0 ? (sales - avgSales) / avgSales : null;

    // yesterday's ratio, to know whether the low ROAS lasted two days
    const y = days.get(addDays(dataDay, -1));
    const yTarget = targetOf(y) ?? target;
    const yRoas = y ? roasOf(y.penjualan, y.biaya) : null;
    const yLow = yRoas !== null && !!yTarget && yRoas / yTarget < RULES.redRatio;

    const reasons: string[] = [];
    let colour: Colour = 'green';
    const pct = (v: number) => `${Math.round(Math.abs(v) * 100)}%`;
    const x = (v: number) => `${(Math.round(v * 10) / 10).toString().replace('.', ',')}x`;
    if (!has(d)) { colour = 'grey'; reasons.push('Sesi 1 belum diinput'); }
    else {
      const red: string[] = []; const amber: string[] = [];
      if (ratio !== null && ratio < RULES.redRatio) (yLow ? red : amber).push(`ROAS ${x(roas!)} vs target ${x(target!)}${yLow ? ', 2 hari' : ''}`);
      else if (ratio !== null && ratio < 1) amber.push(`ROAS ${x(roas!)} sedikit di bawah target ${x(target!)}`);
      if (cost > 0 && sales === 0) red.push('ada biaya iklan, penjualan 0');
      else if (salesVsAvg !== null && salesVsAvg < -RULES.salesDrop && cost >= avgCost * 0.9) red.push(`sales turun ${pct(salesVsAvg)} dari rata-rata 7 hari`);
      if (used !== null && used < RULES.lowBudget) red.push(`modal terpakai hanya ${pct(used)}`);
      else if (used !== null && used > RULES.overBudget) amber.push(`biaya ${pct(used)} dari modal harian`);
      if (trend !== null && trend < -RULES.trendDown) amber.push(`ROAS 7 hari turun ${pct(trend)}`);
      if (red.length) { colour = 'red'; reasons.push(...red, ...amber); }
      else if (amber.length) { colour = 'amber'; reasons.push(...amber); }
    }

    // did somebody change the budget or the target on the report day?
    const todays = g.list.filter((r) => r.report_date === reportDay).sort((a, b) => a.session - b.session);
    const beforeList = g.list.filter((r) => r.report_date < reportDay).sort((a, b) => a.report_date.localeCompare(b.report_date) || a.session - b.session);
    let acted: boolean | null = null;
    let raised: { modal: boolean; target: boolean } | null = null;
    const base = beforeList[beforeList.length - 1];
    if (todays.length && base) {
      const was = settingsOf(base);
      acted = todays.some((r) => { const s = settingsOf(r); return s.modal !== was.modal || s.target !== was.target; });
      raised = { modal: todays.some((r) => settingsOf(r).modal > was.modal), target: todays.some((r) => settingsOf(r).target > was.target) };
    }
    // how many days in a row the settings stayed the same (the last session of each day)
    const lastOfDay = new Map<string, InputReport>();
    for (const r of g.list) { const cur = lastOfDay.get(r.report_date); if (!cur || r.session > cur.session) lastOfDay.set(r.report_date, r); }
    const daysSorted = Array.from(lastOfDay.keys()).filter((dd) => dd <= reportDay).sort().reverse();
    let sameDays = 0;
    if (daysSorted.length) {
      const now = settingsOf(lastOfDay.get(daysSorted[0])!);
      for (const dd of daysSorted) { const v = settingsOf(lastOfDay.get(dd)!); if (v.modal === now.modal && v.target === now.target) sameDays++; else break; }
    }
    // growth: on target and the money ran out -> the advertiser should raise the budget or the target
    const scaleReady = colour !== 'grey' && colour !== 'red' && ratio !== null && ratio >= 1 && used !== null && used >= RULES.fullBudget;
    const raisedAny = !!raised && (raised.modal || raised.target);
    if (scaleReady && !raisedAny) {
      colour = 'blue';
      reasons.unshift(`ROAS ${x(roas!)} di atas target ${x(target!)} dan modal habis (${pct(used!)}), belum dinaikkan${sameDays >= RULES.stagnantDays ? `, setelan sama ${sameDays} hari` : ''}`);
    } else if (colour === 'green' && sameDays >= RULES.stagnantDays + 2 && ratio !== null && ratio >= 1) {
      reasons.push(`setelan sama ${sameDays} hari`);
    }

    rows.push({
      client: input.clientName(g.clientId), store: g.store, advertiser: input.advertiserOf(g.clientId, g.store),
      colour, reasons, sales, cost, modal, roas, target, ratio, used, trend, salesVsAvg, acted, scaleReady, raised, sameDays,
      days, sessions: new Set(todays.map((r) => r.session)),
    });
  }

  const totalsOn = (day: string): Totals => {
    let sales = 0; let cost = 0; let modal = 0; let tCost = 0; let tNeed = 0; let uCost = 0;
    for (const r of rows) {
      const v = r.days.get(day);
      if (!has(v)) continue;
      sales += v!.penjualan; cost += v!.biaya;
      const t = targetOf(v);
      if (t && v!.biaya > 0) { tCost += v!.biaya; tNeed += v!.biaya * t; }
      if (v!.modal > 0) { modal += v!.modal; uCost += v!.biaya; }
    }
    return { sales, cost, roas: roasOf(sales, cost), target: tCost > 0 ? tNeed / tCost : null, used: modal > 0 ? uCost / modal : null };
  };
  const weekDays = Array.from({ length: 7 }, (_, i) => totalsOn(addDays(dataDay, -(i + 1)))).filter((t) => t.cost > 0);
  const avg = (f: (t: Totals) => number | null) => { const v = weekDays.map(f).filter((n): n is number => n !== null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  const week: Totals = { sales: avg((t) => t.sales) || 0, cost: avg((t) => t.cost) || 0, roas: avg((t) => t.roas), target: avg((t) => t.target), used: avg((t) => t.used) };

  const counts: Record<Colour, number> = { red: 0, blue: 0, amber: 0, green: 0, grey: 0 };
  for (const r of rows) counts[r.colour]++;
  const today = totalsOn(dataDay);
  const withData = rows.length - counts.grey;
  const redShare = withData ? counts.red / withData : 0;
  const achievement = today.roas !== null && today.target ? today.roas / today.target : null;
  const verdict: AdsHealth['verdict'] = !withData ? 'BELUM ADA DATA'
    : redShare <= 0.15 && (achievement === null || achievement >= 1) ? 'SEHAT'
    : redShare <= 0.35 && (achievement === null || achievement >= RULES.redRatio) ? 'PERLU PERHATIAN' : 'BURUK';

  const byAdv = new Map<string, Row[]>();
  for (const r of rows) byAdv.set(r.advertiser, [...(byAdv.get(r.advertiser) || []), r]);
  const advertisers: AdvertiserScore[] = Array.from(byAdv.entries()).map(([name, list]) => {
    let got = 0; let need = 0;
    for (const r of list) if (r.target && r.cost > 0) { got += r.sales; need += r.cost * r.target; }
    const n = (c: Colour) => list.filter((r) => r.colour === c).length;
    const s = (k: number) => list.filter((r) => r.sessions.has(k)).length;
    const red = list.filter((r) => r.colour === 'red');
    const ready = list.filter((r) => r.scaleReady);
    return { name, stores: list.length, green: n('green'), blue: n('blue'), amber: n('amber'), red: n('red'), grey: n('grey'), scaleReady: ready.length, scaleTaken: ready.filter((r) => r.raised && (r.raised.modal || r.raised.target)).length, s1: s(1), s2: s(2), s3: s(3), achievement: need > 0 ? got / need : null, redActed: red.filter((r) => r.acted).length, redTotal: red.length };
  }).sort((a, b) => a.name.localeCompare(b.name));

  const order: Record<Colour, number> = { red: 0, blue: 1, amber: 2, grey: 3, green: 4 };
  return {
    reportDay, dataDay, verdict, counts, today, yesterday: totalsOn(addDays(dataDay, -1)), week,
    // within a colour: the biggest spend first (that is where the money is)
    stores: rows.map(({ days: _d, sessions: _s, ...r }) => r).sort((a, b) => order[a.colour] - order[b.colour] || b.cost - a.cost),
    advertisers,
  };
}

/** Three lines for the WhatsApp caption of the daily report. */
export function healthSummary(h: AdsHealth): string {
  const short = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1).replace('.', ',')} M` : n >= 1e6 ? `${Math.round(n / 1e6)} jt` : `${Math.round(n / 1e3)} rb`);
  const x = (n: number | null) => (n === null ? '-' : `${(Math.round(n * 10) / 10).toString().replace('.', ',')}x`);
  const names = (list: StoreHealth[]) => list.slice(0, 3).map((s) => s.store.replace(/^(ProOne|Reline|Alpha|Lighting Solution)\s*-\s*/i, '')).join(', ') + (list.length > 3 ? ` +${list.length - 3}` : '');
  const red = h.stores.filter((s) => s.colour === 'red');
  const blue = h.stores.filter((s) => s.colour === 'blue');
  return [
    `Advertising ${h.verdict}: ${h.counts.green} hijau, ${h.counts.blue} peluang naik, ${h.counts.amber} kuning, ${h.counts.red} merah, ${h.counts.grey} tanpa data`,
    `Biaya ${short(h.today.cost)}, sales ${short(h.today.sales)}, ROAS ${x(h.today.roas)} (target ${x(h.today.target)})`,
    `Merah: ${red.length ? names(red) : '-'}${blue.length ? ` | Naikkan: ${names(blue)}` : ''}`,
  ].join('\n');
}
