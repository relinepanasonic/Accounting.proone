import React from 'react';
import { Page, View, Text, Svg, Polyline, StyleSheet } from '@react-pdf/renderer';
import { pdfText } from './weekly-pdf';
import type { AdminTable, AdminTableCell } from './bod-admin-table';

/** The Admin > Performance screen as a PDF page (daily BOD report and weekly report): Project, Client, Store, the weeks of the month, Status. */

const INK = '#111827', MUTED = '#6b7280', LINE = '#e5e7eb', GREEN = '#059669', AMBER = '#d97706', RED = '#dc2626', BLUE = '#0284c7';
const MONTH_ID = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
const bold = { fontFamily: 'Roboto', fontWeight: 700 as const };

const st = StyleSheet.create({
  page: { padding: 24, paddingBottom: 36, fontFamily: 'Roboto', fontSize: 8.5, color: INK },
  band: { backgroundColor: '#1f2937', borderRadius: 6, paddingVertical: 8, paddingHorizontal: 12, marginBottom: 6, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  head: { flexDirection: 'row', alignItems: 'flex-end', backgroundColor: '#f3f4f6', borderBottomWidth: 1, borderBottomColor: INK, paddingVertical: 4, paddingHorizontal: 4 },
  row: { flexDirection: 'row', alignItems: 'center', borderBottomWidth: 1, borderBottomColor: LINE, paddingVertical: 3.6, paddingHorizontal: 4 },
  th: { fontSize: 7, color: MUTED, ...bold, letterSpacing: 0.4 },
  footer: { position: 'absolute', bottom: 14, left: 24, right: 24, fontSize: 7, color: MUTED },
});

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}...` : s);

function Cell({ c }: { c: AdminTableCell }) {
  if (c.count === null) return <Text style={{ color: '#d1d5db' }}>-</Text>;
  if (c.count === 0) return <Text style={{ color: RED, ...bold }}>x</Text>;
  const full = c.count >= 5;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      {full && <Svg width={8} height={8} style={{ marginRight: 2 }}><Polyline points="1,4.5 3,6.5 7,1.5" stroke={GREEN} strokeWidth={1.3} fill="none" /></Svg>}
      <Text style={{ color: full ? GREEN : AMBER, ...bold }}>{c.count}/5</Text>
      {c.sent && <Svg width={9} height={9} style={{ marginLeft: 2.5 }}><Polyline points="0.5,3.5 8.5,0.5 5.5,8.5 4,5 0.5,3.5" stroke={BLUE} strokeWidth={0.9} fill="none" /></Svg>}
    </View>
  );
}

export function AdminPerformancePage({ t, title, kicker, right, footer }: { t: AdminTable; title: string; kicker: string; right: string; footer: string }) {
  const weekW = `${40 / t.weeks.length}%`;
  const range = (w: { monday: string; sunday: string }) => {
    const m = Number(w.sunday.slice(5, 7));
    return `${Number(w.monday.slice(8, 10))}-${Number(w.sunday.slice(8, 10))}${m !== t.month ? ` ${MONTH_ID[m - 1].slice(0, 3)}` : ''}`;
  };
  const late = t.rows.filter((r) => r.status === 'late').length;
  return (
    <Page size="A4" orientation="landscape" style={st.page}>
      <View style={st.band}>
        <View>
          <Text style={{ fontSize: 7, color: '#fcd34d', letterSpacing: 1.3 }}>{kicker}</Text>
          <Text style={{ fontSize: 13.5, ...bold, color: '#fff', marginTop: 2 }}>{title}</Text>
        </View>
        <View>
          <Text style={{ fontSize: 10.5, ...bold, color: '#fff', textAlign: 'right' }}>{MONTH_ID[t.month - 1]} {t.year}</Text>
          <Text style={{ fontSize: 7.5, color: '#d1d5db', marginTop: 2, textAlign: 'right' }}>{right}</Text>
        </View>
      </View>
      <Text style={{ fontSize: 7.8, color: MUTED, marginBottom: 4 }}>
        {t.rows.length} toko · {t.rows.length - late} on schedule · {late} late upload. Angka = file yang sudah diupload dari 5; ikon pesawat = laporan sudah terkirim ke grup client; x = kosong; - = belum jatuh tempo.
      </Text>
      <View style={st.head} fixed>
        <Text style={[st.th, { width: '14%' }]}>PROJECT</Text>
        <Text style={[st.th, { width: '17%' }]}>CLIENT</Text>
        <Text style={[st.th, { width: '18%' }]}>STORE NAME</Text>
        {t.weeks.map((w, i) => (
          <View key={w.monday} style={{ width: weekW, alignItems: 'center' }}>
            <Text style={st.th}>WEEK {i + 1}</Text>
            <Text style={{ fontSize: 6.5, color: MUTED }}>{range(w)}</Text>
          </View>
        ))}
        <Text style={[st.th, { width: '11%', textAlign: 'right' }]}>STATUS</Text>
      </View>
      {t.rows.length === 0 && <Text style={{ color: MUTED, paddingTop: 6 }}>Tidak ada toko.</Text>}
      {t.rows.map((r) => (
        <View key={`${r.project}|${r.store}`} style={st.row} wrap={false}>
          <Text style={{ width: '14%', color: MUTED, fontSize: 7.8 }}>{pdfText(r.project)}</Text>
          <Text style={{ width: '17%', fontSize: 8 }}>{cut(pdfText(r.client || '-'), 28)}</Text>
          <Text style={{ width: '18%', ...bold, fontSize: 8 }}>{cut(pdfText(r.store), 30)}</Text>
          {r.cells.map((c, i) => <View key={i} style={{ width: weekW, alignItems: 'center' }}><Cell c={c} /></View>)}
          <View style={{ width: '11%', alignItems: 'flex-end' }}>
            {r.status === null ? <Text style={{ color: '#d1d5db' }}>-</Text> : (
              <Text style={{ fontSize: 6.8, ...bold, color: r.status === 'late' ? RED : GREEN, borderWidth: 0.8, borderColor: r.status === 'late' ? RED : GREEN, borderRadius: 6, paddingVertical: 1.5, paddingHorizontal: 5 }}>
                {r.status === 'late' ? 'LATE UPLOAD' : 'ON SCHEDULE'}
              </Text>
            )}
          </View>
        </View>
      ))}
      <Text style={st.footer} fixed>{footer}</Text>
    </Page>
  );
}
