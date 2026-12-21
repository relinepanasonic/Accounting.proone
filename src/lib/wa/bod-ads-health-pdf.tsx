import React from 'react';
import { Document, Page, View, Text, StyleSheet, renderToBuffer } from '@react-pdf/renderer';
import { dmy } from '@/lib/reports/whatsapp-report';
import { ensureFonts, pdfText, shortRp } from './weekly-pdf';
import { RULES, type AdsHealth, type Colour, type StoreHealth } from './bod-ads-health';

/** The BOD page "is the advertising doing well": verdict, four numbers, the stores that need action, the best ones, the advertisers. */

const GOLD = '#b8901f', INK = '#111827', MUTED = '#6b7280', LINE = '#e5e7eb';
const TONE: Record<Colour, string> = { red: '#dc2626', blue: '#2563eb', amber: '#d97706', green: '#059669', grey: '#9ca3af' };
const VERDICT: Record<AdsHealth['verdict'], string> = { SEHAT: '#059669', 'PERLU PERHATIAN': '#d97706', BURUK: '#dc2626', 'BELUM ADA DATA': '#6b7280' };
const bold = { fontFamily: 'Roboto', fontWeight: 700 as const };

const st = StyleSheet.create({
  page: { padding: 28, paddingBottom: 40, fontFamily: 'Roboto', fontSize: 9, color: INK },
  band: { backgroundColor: '#1f2937', borderRadius: 6, paddingVertical: 9, paddingHorizontal: 14, marginBottom: 8, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  h2: { fontSize: 10.5, ...bold, color: GOLD, marginTop: 8, marginBottom: 3 },
  kpi: { flexGrow: 1, flexBasis: 0, marginRight: 6, borderWidth: 1, borderColor: LINE, borderRadius: 5, padding: 7 },
  head: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: INK, paddingBottom: 3 },
  row: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: LINE, paddingVertical: 3, alignItems: 'center' },
  th: { fontSize: 7, color: MUTED, ...bold },
  footer: { position: 'absolute', bottom: 16, left: 28, right: 28, fontSize: 6.8, color: MUTED },
});

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}...` : s);
const x = (n: number | null) => (n === null ? '-' : `${(Math.round(n * 10) / 10).toString().replace('.', ',')}x`);
const pc = (n: number | null) => (n === null ? '-' : `${Math.round(n * 100)}%`);
const storeName = (s: string) => s.replace(/^(ProOne|Reline|Alpha|Lighting Solution)\s*-\s*/i, '');
const delta = (now: number | null, before: number | null) => {
  if (now === null || !before) return null;
  const d = (now - before) / before;
  return `${d >= 0 ? '+' : '-'}${Math.round(Math.abs(d) * 100)}%`;
};

function Kpi({ label, value, sub, vsY, vsW, goodUp }: { label: string; value: string; sub?: string; vsY: string | null; vsW: string | null; goodUp?: boolean }) {
  const tone = (d: string | null) => (!d || goodUp === undefined ? MUTED : (d.startsWith('+') === goodUp ? TONE.green : TONE.red));
  return (
    <View style={st.kpi}>
      <Text style={{ fontSize: 6.8, color: MUTED, letterSpacing: 0.5 }}>{label}</Text>
      <Text style={{ fontSize: 13, ...bold, marginTop: 2 }}>{value}</Text>
      {sub ? <Text style={{ fontSize: 7.5, color: MUTED, marginTop: 1 }}>{sub}</Text> : null}
      <View style={{ flexDirection: 'row', marginTop: 3 }}>
        <Text style={{ fontSize: 7, color: tone(vsY), marginRight: 6 }}>{vsY ?? '-'} vs kemarin</Text>
        <Text style={{ fontSize: 7, color: tone(vsW) }}>{vsW ?? '-'} vs 7 hari</Text>
      </View>
    </View>
  );
}

const COUNT_COLS: Array<[Colour, string]> = [['green', 'HIJAU'], ['blue', 'BIRU'], ['amber', 'KUNING'], ['red', 'MERAH'], ['grey', 'ABU']];
const COUNT_KEY = { green: 'green', blue: 'blue', amber: 'amber', red: 'red', grey: 'grey' } as const;

const Dot = ({ c }: { c: Colour }) => <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: TONE[c], marginRight: 4 }} />;

function StoreTable({ rows, action }: { rows: StoreHealth[]; action: boolean }) {
  return (
    <View>
      <View style={st.head}>
        <Text style={[st.th, { width: '27%' }]}>CLIENT · TOKO</Text>
        <Text style={[st.th, { width: '10%' }]}>PIC</Text>
        <Text style={[st.th, { width: '10%', textAlign: 'right' }]}>BIAYA</Text>
        <Text style={[st.th, { width: '12%', textAlign: 'right' }]}>ROAS/TARGET</Text>
        <Text style={[st.th, { width: action ? '31%' : '41%', paddingLeft: 8 }]}>{action ? 'ALASAN' : 'CATATAN'}</Text>
        {action ? <Text style={[st.th, { width: '10%', textAlign: 'right' }]}>DITINDAK?</Text> : null}
      </View>
      {rows.map((r) => (
        <View key={`${r.client}|${r.store}`} style={st.row} wrap={false}>
          <View style={{ width: '27%', flexDirection: 'row', alignItems: 'center' }}>
            <Dot c={r.colour} />
            <View>
              <Text style={{ fontSize: 8, ...bold }}>{cut(pdfText(r.client), 27)}</Text>
              <Text style={{ fontSize: 6.8, color: MUTED }}>{cut(pdfText(storeName(r.store)), 30)}</Text>
            </View>
          </View>
          <Text style={{ width: '10%', fontSize: 7.8 }}>{cut(pdfText(r.advertiser), 11)}</Text>
          <Text style={{ width: '10%', fontSize: 7.8, textAlign: 'right' }}>{r.cost > 0 ? shortRp(r.cost) : '-'}</Text>
          <Text style={{ width: '12%', fontSize: 7.8, textAlign: 'right' }}>{x(r.roas)} / {x(r.target)}</Text>
          <Text style={{ width: action ? '31%' : '41%', fontSize: 7, color: MUTED, paddingLeft: 8 }}>
            {action ? pdfText(r.reasons.slice(0, 2).join('; ')) : `sales ${shortRp(r.sales)}${r.used !== null ? `, modal terpakai ${pc(r.used)}` : ''}`}
          </Text>
          {action ? <Text style={{ width: '10%', fontSize: 7.8, textAlign: 'right', ...bold, color: r.acted ? TONE.green : r.acted === false ? TONE.red : MUTED }}>{r.acted === null ? 'belum ada log' : r.acted ? 'Ya' : 'Belum'}</Text> : null}
        </View>
      ))}
    </View>
  );
}

export function AdsHealthPage({ h, kicker = 'PROFESSOR ONLINE · CONTOH HALAMAN BOD', title = 'Advertising: bagus atau tidak?' }: { h: AdsHealth; kicker?: string; title?: string }) {
  const red = h.stores.filter((s) => s.colour === 'red');
  const amber = h.stores.filter((s) => s.colour === 'amber');
  const ready = h.stores.filter((s) => s.scaleReady).sort((a, b) => b.cost - a.cost);
  const best = h.stores.filter((s) => s.colour === 'green' && s.ratio !== null && !s.scaleReady).sort((a, b) => b.sales - a.sales).slice(0, 3);
  const t = h.today;
  return (
    <Page size="A4" style={st.page}>
      <View style={st.band}>
        <View>
          <Text style={{ fontSize: 7.5, color: '#fcd34d', letterSpacing: 1.4 }}>{kicker}</Text>
          <Text style={{ fontSize: 15, ...bold, color: '#fff', marginTop: 2 }}>{title}</Text>
        </View>
        <View>
          <Text style={{ fontSize: 11, ...bold, color: '#fff', textAlign: 'right' }}>Data {dmy(h.dataDay)}</Text>
          <Text style={{ fontSize: 8, color: '#d1d5db', marginTop: 2, textAlign: 'right' }}>dilaporkan {dmy(h.reportDay)}</Text>
        </View>
      </View>

      <View style={{ borderWidth: 1.5, borderColor: VERDICT[h.verdict], borderRadius: 6, padding: 8, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 7 }}>
        <Text style={{ fontSize: 17, ...bold, color: VERDICT[h.verdict] }}>{h.verdict}</Text>
        <View style={{ flexDirection: 'row' }}>
          {([['green', 'hijau'], ['blue', 'peluang naik'], ['amber', 'kuning'], ['red', 'merah'], ['grey', 'tanpa data']] as const).map(([c, label]) => (
            <View key={c} style={{ flexDirection: 'row', alignItems: 'center', marginLeft: 9 }}>
              <Dot c={c} />
              <Text style={{ fontSize: 9.5 }}><Text style={bold}>{h.counts[c]}</Text> {label}</Text>
            </View>
          ))}
        </View>
      </View>

      <View style={{ flexDirection: 'row' }}>
        <Kpi label="BIAYA IKLAN" value={shortRp(t.cost)} vsY={delta(t.cost, h.yesterday.cost)} vsW={delta(t.cost, h.week.cost)} />
        <Kpi label="PENJUALAN" value={shortRp(t.sales)} vsY={delta(t.sales, h.yesterday.sales)} vsW={delta(t.sales, h.week.sales)} goodUp />
        <Kpi label="ROAS" value={x(t.roas)} sub={`target ${x(t.target)}`} vsY={delta(t.roas, h.yesterday.roas)} vsW={delta(t.roas, h.week.roas)} goodUp />
        <Kpi label="MODAL TERPAKAI" value={pc(t.used)} sub="biaya / modal harian" vsY={delta(t.used, h.yesterday.used)} vsW={delta(t.used, h.week.used)} />
      </View>

      <Text style={st.h2}>Perlu tindakan: {red.length} toko merah{red.length > 8 ? ' (8 dengan biaya terbesar)' : ''}</Text>
      {red.length ? <StoreTable rows={red.slice(0, 8)} action /> : <Text style={{ fontSize: 8.5, color: MUTED }}>Tidak ada toko merah.</Text>}

      <Text style={st.h2}>Peluang naik: ROAS sudah di atas target dan modal habis ({ready.length} toko)</Text>
      {ready.length === 0 ? <Text style={{ fontSize: 8.5, color: MUTED }}>Tidak ada toko yang sudah di atas target dengan modal habis.</Text> : (
        <View>
          <View style={st.head}>
            <Text style={[st.th, { width: '27%' }]}>CLIENT · TOKO</Text>
            <Text style={[st.th, { width: '10%' }]}>PIC</Text>
            <Text style={[st.th, { width: '13%', textAlign: 'right' }]}>ROAS/TARGET</Text>
            <Text style={[st.th, { width: '12%', textAlign: 'right' }]}>MODAL PAKAI</Text>
            <Text style={[st.th, { width: '14%', textAlign: 'right' }]}>SETELAN SAMA</Text>
            <Text style={[st.th, { width: '24%', textAlign: 'right' }]}>DINAIKKAN HARI INI?</Text>
          </View>
          {ready.map((r) => {
            const up = r.raised ? [r.raised.modal ? 'Modal' : '', r.raised.target ? 'Target ROAS' : ''].filter(Boolean).join(' + ') : '';
            return (
              <View key={`${r.client}|${r.store}`} style={st.row} wrap={false}>
                <View style={{ width: '27%', flexDirection: 'row', alignItems: 'center' }}>
                  <Dot c={r.colour} />
                  <View>
                    <Text style={{ fontSize: 8, ...bold }}>{cut(pdfText(r.client), 27)}</Text>
                    <Text style={{ fontSize: 6.8, color: MUTED }}>{cut(pdfText(storeName(r.store)), 30)}</Text>
                  </View>
                </View>
                <Text style={{ width: '10%', fontSize: 7.8 }}>{cut(pdfText(r.advertiser), 11)}</Text>
                <Text style={{ width: '13%', fontSize: 7.8, textAlign: 'right' }}>{x(r.roas)} / {x(r.target)}</Text>
                <Text style={{ width: '12%', fontSize: 7.8, textAlign: 'right' }}>{pc(r.used)}</Text>
                <Text style={{ width: '14%', fontSize: 7.8, textAlign: 'right', color: r.sameDays >= RULES.stagnantDays ? TONE.amber : INK }}>{r.sameDays} hari</Text>
                <Text style={{ width: '24%', fontSize: 7.8, textAlign: 'right', ...bold, color: up ? TONE.green : r.raised === null ? MUTED : TONE.blue }}>{up ? `Ya, ${up} naik` : r.raised === null ? 'belum ada log' : 'Belum'}</Text>
              </View>
            );
          })}
        </View>
      )}

      {amber.length > 0 && (
        <View>
          <Text style={st.h2}>Dipantau: {amber.length} toko kuning</Text>
          <Text style={{ fontSize: 7.8, lineHeight: 1.45 }}>{amber.map((s) => `${pdfText(storeName(s.store))} (${x(s.roas)}/${x(s.target)})`).join(' · ')}</Text>
        </View>
      )}

      {best.length > 0 && (
        <View>
          <Text style={st.h2}>Berjalan baik (penjualan terbesar)</Text>
          <StoreTable rows={best} action={false} />
        </View>
      )}

      <Text style={st.h2}>Advertiser</Text>
      <View style={st.head}>
        <Text style={[st.th, { width: '13%' }]}>NAMA</Text>
        <Text style={[st.th, { width: '6%', textAlign: 'center' }]}>TOKO</Text>
        {COUNT_COLS.map(([c, label]) => <Text key={c} style={[st.th, { width: '7.4%', textAlign: 'center', color: TONE[c] }]}>{label}</Text>)}
        <Text style={[st.th, { width: '17%', textAlign: 'center' }]}>SESI 1 · 2 · 3</Text>
        <Text style={[st.th, { width: '11%', textAlign: 'right' }]}>ROAS/TARGET</Text>
        <Text style={[st.th, { width: '8.5%', textAlign: 'right' }]}>MERAH DITINDAK</Text>
        <Text style={[st.th, { width: '7.5%', textAlign: 'right' }]}>PELUANG DIAMBIL</Text>
      </View>
      {h.advertisers.map((a) => {
        const sesi = (n: number) => (n >= a.stores ? TONE.green : n === 0 ? TONE.red : TONE.amber);
        return (
          <View key={a.name} style={[st.row, { paddingVertical: 4 }]} wrap={false}>
            <Text style={{ width: '13%', fontSize: 8.5, ...bold }}>{pdfText(a.name)}</Text>
            <Text style={{ width: '6%', fontSize: 9, textAlign: 'center', ...bold }}>{a.stores}</Text>
            {COUNT_COLS.map(([c]) => {
              const n = a[COUNT_KEY[c]];
              return (
                <View key={c} style={{ width: '7.4%', alignItems: 'center' }}>
                  <View style={{ width: 22, borderRadius: 3, paddingVertical: 1.5, alignItems: 'center', backgroundColor: n ? TONE[c] : 'transparent' }}><Text style={{ fontSize: 8.5, ...bold, color: n ? '#fff' : '#d1d5db' }}>{n}</Text></View>
                </View>
              );
            })}
            <Text style={{ width: '17%', fontSize: 8.2, textAlign: 'center' }}>
              <Text style={{ color: sesi(a.s1), ...bold }}>{a.s1}/{a.stores}</Text> · <Text style={{ color: sesi(a.s2), ...bold }}>{a.s2}/{a.stores}</Text> · <Text style={{ color: sesi(a.s3), ...bold }}>{a.s3}/{a.stores}</Text>
            </Text>
            <Text style={{ width: '11%', fontSize: 8.5, textAlign: 'right', ...bold, color: a.achievement === null ? MUTED : a.achievement >= 1 ? TONE.green : a.achievement >= RULES.redRatio ? TONE.amber : TONE.red }}>{pc(a.achievement)}</Text>
            <Text style={{ width: '8.5%', fontSize: 8.2, textAlign: 'right', ...bold, color: !a.redTotal ? MUTED : a.redActed >= a.redTotal ? TONE.green : a.redActed === 0 ? TONE.red : TONE.amber }}>{a.redTotal ? `${a.redActed} / ${a.redTotal}` : '-'}</Text>
            <Text style={{ width: '7.5%', fontSize: 8.2, textAlign: 'right', ...bold, color: !a.scaleReady ? MUTED : a.scaleTaken < a.scaleReady ? TONE.blue : TONE.green }}>{a.scaleReady ? `${a.scaleTaken} / ${a.scaleReady}` : '-'}</Text>
          </View>
        );
      })}

      <Text style={st.footer} fixed>
        Merah: ROAS di bawah {RULES.redRatio * 100}% target 2 hari berturut, atau sales turun lebih dari {RULES.salesDrop * 100}% dengan biaya tetap, atau modal terpakai di bawah {RULES.lowBudget * 100}%, atau ada biaya tanpa penjualan. Kuning: di bawah target, tren ROAS 7 hari turun lebih dari {RULES.trendDown * 100}%, atau biaya di atas modal. Biru (peluang naik): ROAS sudah di atas target dan modal terpakai minimal {RULES.fullBudget * 100}%, tetapi Modal Harian dan Target ROAS tidak dinaikkan pada hari laporan. Abu: Sesi 1 belum diinput. Ditindak = Modal Harian atau Target ROAS diubah pada hari laporan. Sumber: Input Log advertiser.
      </Text>
    </Page>
  );
}

export async function renderAdsHealthPdf(h: AdsHealth): Promise<Buffer> {
  ensureFonts();
  return renderToBuffer(<Document><AdsHealthPage h={h} /></Document>);
}
