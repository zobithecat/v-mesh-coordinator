// Edge router (edged, the Pi on the tailnet) — room positioning anchor calibration API
// (2026-11-04 전언; response shape from BLE_6_lora_combo PR #12). The phone only says "the tag
// is under anchor X now"; collection, solving and applying the per-anchor offsets happen on the
// Pi, where positions are computed.
//
// Reachable only while the phone is on the tailnet (Tailscale). Every call has a short timeout
// so a phone off the tailnet fails in seconds, not minutes.
import { useStore } from '../store/useStore';

export interface Space { anchors: Record<string, [number, number]>; w: number | null; h: number | null; anchorZ: number | null; tagZ: number | null; raw: any }
/** One anchor the tag stood under: reports collected there, how many anchors those reports covered. */
export interface Station { n: number; anchors: number; done: boolean }
export interface CalibResult {
  offsetCm: Record<string, number>;
  samplesByAnchor: Record<string, number>; samples: number; // per-anchor counts and their sum
  stationsUsed: string[];
  errBeforeM: number | null; errAfterM: number | null; tag: string | null; ts: number | null;
}
/** Anchor auto-calibration: a per-anchor bias common to all tags, plus how well it explains the pairs. */
export interface AutoResult {
  biasCm: Record<string, number>; error: string | null;
  errM: Record<string, number>; residM: Record<string, number>; // per-pair error before / residual after
  rmsBeforeM: number | null; rmsAfterM: number | null;
}
export interface Calib {
  tag: string | null;
  active: { tag: string; anchor: string; untilMs: number; leftS: number } | null; // a mark window open on the Pi
  stations: Record<string, Station>;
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

/** POST /calib/mark {"tag","anchor","dur_s"} → {"ok":true,"until":<epoch s>} */
export async function calibMark(tag: string, anchor: string, durS: number): Promise<{ untilMs: number }> {
  const j = await call('/calib/mark', { tag, anchor, dur_s: durS });
  return { untilMs: epochMs(j?.until) ?? Date.now() + durS * 1000 };
}

function parseResult(r: any): CalibResult | null {
  if (!r || typeof r !== 'object') return null;
  // samples is a per-anchor dict ({"P14":19,…}), stations_used a list of ids (2026-11-05 정정).
  const samplesByAnchor = typeof r.samples === 'object' && r.samples ? numMap(r.samples) : {};
  const samples = typeof r.samples === 'number' ? r.samples : Object.values(samplesByAnchor).reduce((a, b) => a + b, 0);
  const stationsUsed: string[] = Array.isArray(r.stations_used) ? r.stations_used.map(String) : [];
  return { offsetCm: numMap(r.offset_cm), samplesByAnchor, samples, stationsUsed, errBeforeM: num(r.err_before_m), errAfterM: num(r.err_after_m), tag: r.tag ? String(r.tag) : null, ts: num(r.ts) };
}
function parseAuto(x: any): AutoResult | null {
  if (!x || typeof x !== 'object') return null;
  return { biasCm: numMap(x.bias_cm), error: x.error ? String(x.error) : null, errM: numMap(x.err_m), residM: numMap(x.resid_m), rmsBeforeM: num(x.rms_before_m), rmsAfterM: num(x.rms_after_m) };
}

/** GET /calib — PR #12 shape: tag, active, stations, offset_cm, bias_cm, result, auto */
export async function getCalib(): Promise<Calib> {
  const j = await call('/calib');
  const stations: Record<string, Station> = {};
  for (const [id, x] of Object.entries((j?.stations ?? {}) as Record<string, any>)) stations[id] = { n: num(x?.n) ?? 0, anchors: num(x?.anchors) ?? 0, done: !!x?.done };
  const a = j?.active;
  const active = a && a.anchor ? { tag: String(a.tag ?? ''), anchor: String(a.anchor), untilMs: epochMs(a.until) ?? Date.now() + (num(a.left_s) ?? 0) * 1000, leftS: num(a.left_s) ?? 0 } : null;
  const au = j?.auto;
  const auto = au && typeof au === 'object'
    ? { leftS: num(au.left_s) ?? 0, pairs: num(au.pairs) ?? 0, result: parseAuto(au.result) }
    : null;
  return { tag: j?.tag ? String(j.tag) : null, active, stations, offsetCm: numMap(j?.offset_cm), biasCm: numMap(j?.bias_cm), result: parseResult(j?.result), auto, raw: j };
}

/** POST /calib/solve → per-anchor offsets (cm) and the error before/after, stored on the Pi.
 *  Needs ≥ 2 stations that saw ≥ 3 anchors, else 400 with the reason (thrown as the message). */
export async function calibSolve(mode?: 'auto'): Promise<Calib> {
  await call('/calib/solve', mode ? { mode } : {});
  return getCalib();
}

/** POST /calib/auto {"dur_s"} — anchor auto-calibration from the tag's normal rounds; then solve mode=auto. */
export async function calibAuto(durS: number): Promise<void> { await call('/calib/auto', { dur_s: durS }); }

/** POST /calib/clear → start over */
export async function calibClear(): Promise<void> { await call('/calib/clear', {}); }

/**
 * Straight-line distance from a tag standing under anchor `under` (chest height) to anchor `to`,
 * in metres — the "정답" the Pi scores against. Shown so the user can sanity-check the room model.
 */
export function expectedDistanceM(space: Space, under: string, to: string): number | null {
  const a = space.anchors[under]; const b = space.anchors[to];
  if (!a || !b) return null;
  const dz = (space.anchorZ ?? 2.4) - (space.tagZ ?? 1.5);
  return Math.hypot(a[0] - b[0], a[1] - b[1], dz);
}
