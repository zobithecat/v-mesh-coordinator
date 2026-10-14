// Run export: one CSV per run — a commented meta header, then every received probe and
// every marker as rows of one table (kind = rx | marker), so two phones' files merge on
// (run, seq) with nothing but a spreadsheet.
import { useStore } from '../store/useStore';
import { Run } from '../store/types';

const esc = (v: string | number | null | undefined) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export const RUN_CSV_HEADER = 'kind,run,seq,tx_ts_s,rx_at_ms,rx_iso,rssi,snr,hops,tx_lat,tx_lon,rx_lat,rx_lon,dist_m,via,via_name,marker_kind,text,partial,latency_ms';

export function runCsv(runId: string): string {
  const st = useStore.getState();
  const r: Run | undefined = st.runs[runId];
  const via = (id: string) => esc(st.devices[id]?.name ?? st.links[id]?.name ?? '');
  const rows: string[] = [];
  if (r) {
    rows.push(`# run,${r.id}`);
    rows.push(`# role,${r.role}`);
    rows.push(`# via,${r.via},${st.devices[r.via]?.name ?? ''}`);
    rows.push(`# plan,count=${r.plan.count},interval_ms=${r.plan.intervalMs},size_b=${r.plan.sizeB},pwr_dbm=${r.plan.pwrDbm ?? ''}`);
    rows.push(`# ntp_offset_ms,${r.ntpOffsetMs ?? ''}`);
    rows.push(`# started,${new Date(r.startedAt).toISOString()},${r.startedAt}`);
    rows.push(`# ended,${r.endedAt ? new Date(r.endedAt).toISOString() : ''},${r.endedAt ?? ''}`);
    rows.push(`# note,${esc(r.note)}`);
  }
  rows.push(RUN_CSV_HEADER);
  // the sender's own log: one row per probe it sent, so two phones' files merge on (run, seq)
  const tx = st.txLog.filter((x) => x.run === runId).slice().sort((a, b) => a.seq - b.seq);
  for (const x of tx) {
    rows.push([
      'tx', x.run, x.seq, Math.floor(x.at / 1000), x.at, new Date(x.at).toISOString(), '', '', '',
      x.lat?.toFixed(5) ?? '', x.lon?.toFixed(5) ?? '', '', '', '', x.via, via(x.via), '', x.mode, '', '',
    ].join(','));
  }
  const rx = st.rxLog.filter((x) => x.run === runId).slice().sort((a, b) => a.seq - b.seq || a.rxAt - b.rxAt);
  for (const x of rx) {
    const latency = x.txTs ? x.rxAt - x.txTs * 1000 : '';
    rows.push([
      'rx', x.run, x.seq, x.txTs, x.rxAt, new Date(x.rxAt).toISOString(), x.rssi ?? '', x.snr ?? '', x.hops,
      x.txLat?.toFixed(5) ?? '', x.txLon?.toFixed(5) ?? '', x.rxLat?.toFixed(5) ?? '', x.rxLon?.toFixed(5) ?? '', x.distM ?? '',
      x.via, via(x.via), '', '', x.partial ? 1 : 0, latency,
    ].join(','));
  }
  const mk = st.markers.filter((m) => m.run === runId).slice().sort((a, b) => a.at - b.at);
  for (const m of mk) {
    rows.push(['marker', m.run, '', '', m.at, new Date(m.at).toISOString(), '', '', '', '', '', '', '', '', '', '', m.kind, esc(m.text ?? ''), '', ''].join(','));
  }
  return rows.join('\n') + '\n';
}

export const runCsvName = (runId: string) => `vmesh-run-${runId}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '')}.csv`;

/** Auto id: 'R' + MMDD + a letter that is free today (R1012A, R1012B …). */
export function nextRunId(existing: Record<string, unknown>, now = new Date()): string {
  const base = `R${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
  for (let i = 0; i < 26; i++) {
    const id = base + String.fromCharCode(65 + i);
    if (!existing[id]) return id;
  }
  return base + String(now.getHours()).padStart(2, '0');
}
