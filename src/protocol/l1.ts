// PROTOCOL.md §5 — L1 system line parsers. Fields are tab separated; the LAST field of
// each type may itself contain tabs, so every parser splits only its first N tabs.

export function splitTabs(s: string, n: number): string[] {
  // split into at most n+1 parts (first n tabs)
  const out: string[] = [];
  let rest = s;
  for (let i = 0; i < n; i++) {
    const t = rest.indexOf('\t');
    if (t < 0) break;
    out.push(rest.slice(0, t));
    rest = rest.slice(t + 1);
  }
  out.push(rest);
  return out;
}

export interface L1Line {
  type: string; // without the leading '!'
  args: string; // everything after the first tab (may be '')
}

export function parseL1(payload: string): L1Line | null {
  if (!payload.startsWith('!') || payload.startsWith('!!')) return null;
  const t = payload.indexOf('\t');
  const type = t < 0 ? payload.slice(1) : payload.slice(1, t);
  if (!/^[A-Z0-9]{1,6}$/.test(type)) return null;
  return { type, args: t < 0 ? '' : payload.slice(t + 1) };
}

// ---- !CAR  (v1.23) ----
export interface CarBeacon {
  id: string;
  parked: boolean;
  hot: boolean;
  low: boolean;
  tempC: number | null;
  rh: number | null;
  hpa: number | null;
  vbatMv: number | null;
  upS: number | null;
  nbr: number | null;
}
const num = (s: string | undefined): number | null => {
  if (s === undefined || s === '' || s === '-') return null;
  const v = Number(s);
  return Number.isFinite(v) ? v : null;
};
export function parseCar(args: string): CarBeacon | null {
  const f = splitTabs(args, 8);
  if (f.length < 2) return null;
  const st = f[1] || '';
  return {
    id: f[0],
    parked: st[0] === 'P',
    hot: st.includes('H'),
    low: st.includes('L'),
    tempC: num(f[2]),
    rh: num(f[3]),
    hpa: num(f[4]),
    vbatMv: num(f[5]),
    upS: num(f[6]),
    nbr: num(f[7]),
  };
}

// ---- !AIR  (proposed, BLE_6_lora_combo-seeeed) ----
// !AIR\t<id>\t<st>\t<mv>\t<ratio>\t<co>\t<up_s>\t<nbr>   st: '-' none | 'W' warming | 'R' ready, + 'G' = CO over threshold
export interface AirBeacon {
  id: string;
  state: '-' | 'W' | 'R';
  alarm: boolean;
  mv: number | null;
  ratio: number | null;
  coPpm: number | null;
  upS: number | null;
  nbr: number | null;
}
export function parseAir(args: string): AirBeacon | null {
  const f = splitTabs(args, 7);
  if (f.length < 2) return null;
  const st = f[1] || '-';
  const s0 = st[0];
  return {
    id: f[0],
    state: s0 === 'W' || s0 === 'R' ? s0 : '-',
    alarm: st.includes('G'),
    mv: num(f[2]), ratio: num(f[3]), coPpm: num(f[4]), upS: num(f[5]), nbr: num(f[6]),
  };
}

// ---- !POS  (v1.24) ----
// !POS\t<id>\t<lat>\t<lon>\t<acc_m>\t<src>\t<age_s>\t<floor>
export interface PosReport { id: string; lat: number | null; lon: number | null; accM: number | null; src: string; ageS: number | null; floor: string }
export function parsePos(args: string): PosReport | null {
  const f = splitTabs(args, 7);
  if (f.length < 3) return null;
  const lat = num(f[1]); const lon = num(f[2]);
  return {
    id: f[0], lat: lat !== null && Math.abs(lat) <= 90 ? lat : null, lon: lon !== null && Math.abs(lon) <= 180 ? lon : null,
    accM: num(f[3]), src: f[4] ?? '-', ageS: num(f[5]), floor: f[6] ?? '-',
  };
}

// ---- !TM  (v1.25) ----
// !TM\t<id>\t<epoch_s>\t<src>\t<age_s>\t<tz>
export interface TimeReport { id: string; epochS: number | null; src: string; ageS: number | null; tz: string }
export function parseTm(args: string): TimeReport | null {
  const f = splitTabs(args, 4);
  if (f.length < 2) return null;
  return { id: f[0], epochS: num(f[1]), src: f[2] ?? '-', ageS: num(f[3]), tz: f[4] ?? '-' };
}

// ---- !TX  (field-test probe — proposed for PROTOCOL.md §5, not yet registered) ----
// !TX\t<run>\t<seq>\t<ts>\t<lat>\t<lon>\t<pwr>
//   run: run id [A-Za-z0-9]{1,8} · seq: 1.. · ts: sender's epoch seconds · lat/lon: sender's
//   fix (empty = none) · pwr: TX dBm (empty = unknown). Today no firmware has an L1 send
//   verb, so the phone sends this line as the BODY of an ordinary L2 chat and receivers pick
//   it out of the chat body after the "[<id>] " sender prefix (see services/coordinator.ts).
export interface TxProbe { run: string; seq: number; ts: number | null; lat: number | null; lon: number | null; pwr: number | null }
export const TX_RUN_RE = /^[A-Za-z0-9]{1,8}$/;
export function parseTx(args: string): TxProbe | null {
  const f = splitTabs(args, 5);
  if (f.length < 2) return null;
  const run = f[0];
  if (!TX_RUN_RE.test(run)) return null;
  const seq = Number(f[1]);
  if (!/^\d+$/.test(f[1]) || !Number.isSafeInteger(seq) || seq < 1) return null;
  const lat = num(f[3]); const lon = num(f[4]);
  return {
    run, seq, ts: num(f[2]),
    lat: lat !== null && Math.abs(lat) <= 90 ? lat : null,
    lon: lon !== null && Math.abs(lon) <= 180 ? lon : null,
    pwr: num(f[5]),
  };
}
export function formatTx(p: TxProbe): string {
  // PROTOCOL v1.26 (as merged): an unknown field is '-', never empty — two adjacent tabs are
  // the one thing a trimming parser mangles.
  const n = (v: number | null, d?: number) => (v === null ? '-' : d === undefined ? String(v) : v.toFixed(d));
  return `!TX\t${p.run}\t${p.seq}\t${n(p.ts)}\t${n(p.lat, 5)}\t${n(p.lon, 5)}\t${n(p.pwr)}`;
}

// ---- !SOS  (v1.26, SOS profile) ----
// !SOS\t<id>\t<alarm>\t<lat>\t<lon>\t<batt>\t<text>   text is the last field (may contain tabs)
export interface SosReport { id: string; alarm: string; lat: number | null; lon: number | null; batt: number | null; text: string }
export function parseSos(args: string): SosReport | null {
  const f = splitTabs(args, 5);
  if (f.length < 2 || !f[0]) return null;
  const lat = num(f[2]); const lon = num(f[3]);
  return {
    id: f[0], alarm: f[1] || '?',
    lat: lat !== null && Math.abs(lat) <= 90 ? lat : null, lon: lon !== null && Math.abs(lon) <= 180 ? lon : null,
    batt: num(f[4]), text: f[5] ?? '',
  };
}

// ---- !RB  (v1.11) ----
export interface RouterBeacon {
  caps: string;
  ns: string;
  newsRev: string;
  bookRev: string;
  lat: number | null;
  lon: number | null;
  floor: string;
  room: string;
}
export function parseRB(args: string): RouterBeacon {
  const f = splitTabs(args, 7);
  return {
    caps: f[0] ?? '-',
    ns: f[1] ?? '-',
    newsRev: f[2] ?? '-',
    bookRev: f[3] ?? '-',
    lat: num(f[4]),
    lon: num(f[5]),
    floor: f[6] ?? '-',
    room: f[7] ?? '-',
  };
}

// ---- !RS  (v1.17) ----
export interface RelayStatus { id: string; upS: number | null; heard: number | null; fwd: number | null; drop: number | null }
export function parseRS(args: string): RelayStatus {
  const f = splitTabs(args, 4);
  return { id: f[0] ?? '', upS: num(f[1]), heard: num(f[2]), fwd: num(f[3]), drop: num(f[4]) };
}

// ---- !FS  (v1.7) ----
export interface FanStatus { id: string; duty: number | null; rpm: number | null }
export function parseFS(args: string): FanStatus {
  const f = splitTabs(args, 2);
  return { id: f[0] ?? '', duty: num(f[1]), rpm: num(f[2]) };
}

// ---- !AL  (v1.8 / v1.9) ----
export type AlertMType = 'A' | 'U' | 'C' | 'T';
export interface DisasterAlert {
  alertId: string;
  mtype: AlertMType; // unknown → 'A' (fail loud)
  sev: number;
  area: string;
  expMin: number | null;
  ref: string;
  keyid: string;
  text: string;
}
export function parseAL(args: string): DisasterAlert {
  const f = splitTabs(args, 7);
  const m = f[1];
  const mtype: AlertMType = m === 'U' || m === 'C' || m === 'T' ? m : 'A';
  return {
    alertId: f[0] ?? '',
    mtype,
    sev: Math.max(0, Math.min(9, Number(f[2]) || 0)),
    area: f[3] ?? '0',
    expMin: num(f[4]),
    ref: f[5] ?? '-',
    keyid: f[6] ?? '-',
    text: f[7] ?? args,
  };
}

// ---- 1-cell LiPo OCV curve (same table as the pager firmware battery_pct) ----
const BATT: Array<[number, number]> = [
  [4200, 100], [4150, 95], [4110, 90], [4080, 85], [4020, 80], [3980, 75], [3950, 70], [3910, 65],
  [3870, 60], [3850, 55], [3840, 50], [3820, 45], [3800, 40], [3790, 35], [3770, 30], [3750, 25],
  [3730, 20], [3710, 15], [3690, 10], [3610, 5], [3270, 0],
];
export function battPct(mv: number): number {
  if (mv >= BATT[0][0]) return 100;
  for (let i = 1; i < BATT.length; i++) {
    if (mv >= BATT[i][0]) {
      const [m1, p1] = BATT[i];
      const [m0, p0] = BATT[i - 1];
      return Math.round(p1 + ((mv - m1) * (p0 - p1)) / (m0 - m1));
    }
  }
  return 0;
}

/** Status-bearing L1 types whose args are worth keeping on the node row. */
export const INFO_TYPES = new Set(['RB', 'RS', 'CAR', 'FS', 'CS', 'AIR', 'POS', 'TM']);

/** Periodic beacon-class frames the console hides by default. */
export const BEACON_TYPES = new Set(['RS', 'RB', 'CS']);
