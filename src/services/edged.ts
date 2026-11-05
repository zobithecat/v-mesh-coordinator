// Edge router (edged, the Pi on the tailnet) — room positioning anchor calibration API
// (2026-11-04 전언; response shape from BLE_6_lora_combo PR #12). The phone only says "the tag
// is under anchor X now"; collection, solving and applying the per-anchor offsets happen on the
// Pi, where positions are computed.
//
// Reachable only while the phone is on the tailnet (Tailscale). Every call has a short timeout
// so a phone off the tailnet fails in seconds, not minutes.
import { useStore } from '../store/useStore';

export interface Space { anchors: Record<string, [number, number]>; w: number | null; h: number | null; anchorZ: number | null; tagZ: number | null; raw: any }
/**
 * One spot the tag stood at: reports collected there, how many anchors those reports covered.
 * Keyed by anchor id (stood under an anchor) or "x,y" (stood at a room coordinate, #15/#16);
 * x/y are the spot's room coordinates in m either way when edged gives them.
 */
export interface Station { n: number; anchors: number; done: boolean; x: number | null; y: number | null }
/** Where the tag stands for a mark window: right under an anchor, or at a room coordinate (m). */
export type MarkWhere = { anchor: string } | { x: number; y: number };
export interface CalibResult {
  offsetCm: Record<string, number>;
  samplesByAnchor: Record<string, number>; samples: number; // per-anchor counts and their sum
  stationsUsed: string[];
  errBeforeM: number | null; errAfterM: number | null; tag: string | null; ts: number | null;
  model: { k: number; c: number } | null; // the tag's range model d_true ≈ k·d_meas + c, when fitted
  scaleUsed: boolean | null; offsetsUsed: boolean | null; // which parts of the fit edged applied
  losoErrM: number | null; // leave-one-station-out error: fit without one spot, predict it — overfit check
}
/** Anchor auto-calibration: a per-anchor bias common to all tags, plus how well it explains the pairs. */
export interface AutoResult {
  biasCm: Record<string, number>; error: string | null;
  errM: Record<string, number>; residM: Record<string, number>; // per-pair error before / residual after
  rmsBeforeM: number | null; rmsAfterM: number | null;
}
export interface Calib {
  tag: string | null;
  // a mark window open on the Pi: station is the stations key; anchor is null for a coordinate spot
  active: { tag: string; station: string; anchor: string | null; x: number | null; y: number | null; untilMs: number; leftS: number } | null;
  stations: Record<string, Station>;
  rangeModel: { k: number; c: number } | null; // the tag's current distance model on the Pi
  offsetCm: Record<string, number>; // this tag's per-anchor correction (standing calibration)
  biasCm: Record<string, number>; // anchor auto-calibration, common to all tags
  result: CalibResult | null;
  auto: { leftS: number; pairs: number; result: AutoResult | null } | null;
  raw: any;
}

const TIMEOUT_MS = 6000;

export function edgedUrl(): string { return useStore.getState().settings.edgedUrl.replace(/\/+$/, ''); }

async function call(path: string, body?: unknown): Promise<any> {
  const base = edgedUrl();
  if (!base) throw new Error('엣지 라우터 주소가 비어 있습니다 (설정 → 엣지 라우터)');
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(base + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: body === undefined ? { Accept: 'application/json' } : { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: ctl.signal, cache: 'no-store',
    });
    const text = await res.text();
    let json: any = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
    // 400 carries the reason (e.g. solve with only one station): surface it as the message.
    if (!res.ok) throw new Error(`${json?.error ?? json?.err ?? json?.reason ?? (text ? text.slice(0, 160) : '')}${json?.error || json?.err || json?.reason || text ? '' : `HTTP ${res.status}`} (${path} ${res.status})`);
    if (json && json.ok === false) throw new Error(`${path}: ${json.error ?? json.err ?? 'ok:false'}`);
    return json;
  } catch (e: any) {
    if (e?.name === 'AbortError') throw new Error(`${path}: ${TIMEOUT_MS / 1000} s 안에 응답 없음 — 폰이 tailnet(Tailscale)에 있는지 확인`);
    throw e;
  } finally { clearTimeout(timer); }
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
const numMap = (o: any): Record<string, number> => {
  const out: Record<string, number> = {};
  if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) { const n = num(v); if (n !== null) out[k] = n; }
  return out;
};
/** `until` is epoch seconds per the memo; tolerate ms. */
const epochMs = (v: unknown): number | null => { const n = num(v); return n === null ? null : n > 1e12 ? n : n * 1000; };

/** GET /space → anchors: {"P14":[0,0], …}, w, h, anchor_z, tag_z */
export async function getSpace(): Promise<Space> {
  const j = await call('/space');
  const anchors: Record<string, [number, number]> = {};
  for (const [id, xy] of Object.entries(j?.anchors ?? {})) {
    if (Array.isArray(xy)) anchors[id] = [num(xy[0]) ?? 0, num(xy[1]) ?? 0];
    else if (xy && typeof xy === 'object') anchors[id] = [num((xy as any).x) ?? 0, num((xy as any).y) ?? 0];
  }
  return { anchors, w: num(j?.w), h: num(j?.h), anchorZ: num(j?.anchor_z), tagZ: num(j?.tag_z), raw: j };
}

/** Stations key edged uses for a coordinate spot ("2.41,1.69"); matches how /calib reports it. */
export function stationKey(where: MarkWhere): string { return 'anchor' in where ? where.anchor : `${where.x},${where.y}`; }

/**
 * POST /calib/mark {"tag","anchor"|"x","y","dur_s"} → {"ok":true,"until":<epoch s>}.
 * Under an anchor, or at a room coordinate (m, inside 0..w × 0..h, else 400 with the reason). dur_s 10–600.
 */
export async function calibMark(tag: string, where: MarkWhere, durS: number): Promise<{ untilMs: number }> {
  const body = 'anchor' in where ? { tag, anchor: where.anchor, dur_s: durS } : { tag, x: where.x, y: where.y, dur_s: durS };
  const j = await call('/calib/mark', body);
  return { untilMs: epochMs(j?.until) ?? Date.now() + durS * 1000 };
}

const parseModel = (m: any): { k: number; c: number } | null => {
  const k = num(m?.k); const c = num(m?.c);
  return k === null || c === null ? null : { k, c };
};
const bool = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : null);

function parseResult(r: any): CalibResult | null {
  if (!r || typeof r !== 'object') return null;
  // samples is a per-anchor dict ({"P14":19,…}), stations_used a list of ids (2026-11-05 정정).
  const samplesByAnchor = typeof r.samples === 'object' && r.samples ? numMap(r.samples) : {};
  const samples = typeof r.samples === 'number' ? r.samples : Object.values(samplesByAnchor).reduce((a, b) => a + b, 0);
  const stationsUsed: string[] = Array.isArray(r.stations_used) ? r.stations_used.map(String) : [];
  return {
    offsetCm: numMap(r.offset_cm), samplesByAnchor, samples, stationsUsed, errBeforeM: num(r.err_before_m), errAfterM: num(r.err_after_m), tag: r.tag ? String(r.tag) : null, ts: num(r.ts),
    // #15/#16: range model fit and the leave-one-station-out error
    model: parseModel(r.model), scaleUsed: bool(r.scale_used), offsetsUsed: bool(r.offsets_used), losoErrM: num(r.loso_err_m),
  };
}
function parseAuto(x: any): AutoResult | null {
  if (!x || typeof x !== 'object') return null;
  return { biasCm: numMap(x.bias_cm), error: x.error ? String(x.error) : null, errM: numMap(x.err_m), residM: numMap(x.resid_m), rmsBeforeM: num(x.rms_before_m), rmsAfterM: num(x.rms_after_m) };
}

/** GET /calib — PR #12 shape: tag, active, stations, offset_cm, bias_cm, result, auto */
export async function getCalib(): Promise<Calib> {
  const j = await call('/calib');
  const stations: Record<string, Station> = {};
  for (const [id, x] of Object.entries((j?.stations ?? {}) as Record<string, any>)) stations[id] = { n: num(x?.n) ?? 0, anchors: num(x?.anchors) ?? 0, done: !!x?.done, x: num(x?.x), y: num(x?.y) };
  const a = j?.active;
  // #15/#16: active.station is the stations key; anchor may be null (coordinate spot). Older edged: anchor only.
  const aStation = a ? (a.station != null ? String(a.station) : a.anchor != null ? String(a.anchor) : num(a.x) !== null && num(a.y) !== null ? `${a.x},${a.y}` : null) : null;
  const active = a && aStation ? { tag: String(a.tag ?? ''), station: aStation, anchor: a.anchor != null ? String(a.anchor) : null, x: num(a.x), y: num(a.y), untilMs: epochMs(a.until) ?? Date.now() + (num(a.left_s) ?? 0) * 1000, leftS: num(a.left_s) ?? 0 } : null;
  const au = j?.auto;
  const auto = au && typeof au === 'object'
    ? { leftS: num(au.left_s) ?? 0, pairs: num(au.pairs) ?? 0, result: parseAuto(au.result) }
    : null;
  return { tag: j?.tag ? String(j.tag) : null, active, stations, rangeModel: parseModel(j?.range_model), offsetCm: numMap(j?.offset_cm), biasCm: numMap(j?.bias_cm), result: parseResult(j?.result), auto, raw: j };
}

/** POST /calib/solve → per-anchor offsets (cm) and the error before/after, stored on the Pi.
 *  Needs ≥ 2 stations that saw ≥ 3 anchors, else 400 with the reason (thrown as the message). */
export async function calibSolve(mode?: 'auto'): Promise<Calib> {
  await call('/calib/solve', mode ? { mode } : {});
  return getCalib();
}

/** POST /calib/auto {"dur_s"} — anchor auto-calibration from the tag's normal rounds; then solve mode=auto. */
export async function calibAuto(durS: number): Promise<void> { await call('/calib/auto', { dur_s: durS }); }

/** POST /calib/clear {"tag"?, "bias"?} → start over; bias:true also resets the anchor bias (auto-calibration). */
export async function calibClear(opts: { tag?: string | null; bias?: boolean } = {}): Promise<void> {
  const body: Record<string, unknown> = {};
  if (opts.tag) body.tag = opts.tag;
  if (opts.bias) body.bias = true;
  await call('/calib/clear', body);
}

/**
 * Straight-line distance from a tag standing under anchor `under` (chest height) to anchor `to`,
 * in metres — the "정답" the Pi scores against. Shown so the user can sanity-check the room model.
 */
export function expectedDistanceM(space: Space, under: string, to: string): number | null {
  const a = space.anchors[under];
  return a ? expectedDistanceFromM(space, a, to) : null;
}
/** Same, from a room coordinate (m) at chest height to anchor `to`. */
export function expectedDistanceFromM(space: Space, at: [number, number], to: string): number | null {
  const b = space.anchors[to];
  if (!b) return null;
  const dz = (space.anchorZ ?? 2.4) - (space.tagZ ?? 1.5);
  return Math.hypot(at[0] - b[0], at[1] - b[1], dz);
}
/** Is (x, y) inside the room edged knows (0..w × 0..h)? Unknown size → true (let edged decide). */
export function insideRoom(space: Space | null, x: number, y: number): boolean {
  if (!space || space.w === null || space.h === null) return true;
  return x >= 0 && x <= space.w && y >= 0 && y <= space.h;
}
