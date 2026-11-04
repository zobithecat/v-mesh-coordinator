// Edge router (edged, the Pi on the tailnet) — room positioning anchor calibration API
// (2026-11-04 전언). The phone only says "the tag is under anchor X now"; collection,
// solving and applying the per-anchor offsets happen on the Pi, where positions are computed.
//
// Reachable only while the phone is on the tailnet (Tailscale). Every call has a short timeout
// so a phone off the tailnet fails in seconds, not minutes.
import { useStore } from '../store/useStore';

export interface Space { anchors: Record<string, [number, number]>; w: number | null; h: number | null; anchorZ: number | null; tagZ: number | null; raw: any }
export interface CalibAnchor { n: number; done: boolean; offsetCm: number | null; raw: any }
export interface Calib {
  anchors: Record<string, CalibAnchor>;
  errBeforeM: number | null; errAfterM: number | null; // position error before → after the solve
  solved: boolean;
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
    if (!res.ok) throw new Error(`${path}: HTTP ${res.status}${json?.error ? ` · ${json.error}` : text ? ` · ${text.slice(0, 120)}` : ''}`);
    if (json && json.ok === false) throw new Error(`${path}: ${json.error ?? json.err ?? 'ok:false'}`);
    return json;
  } catch (e: any) {
    if (e?.name === 'AbortError') throw new Error(`${path}: ${TIMEOUT_MS / 1000} s 안에 응답 없음 — 폰이 tailnet(Tailscale)에 있는지 확인`);
    throw e;
  } finally { clearTimeout(timer); }
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
/** First present key among several spellings (the edged side is still being written). */
const pick = (o: any, ...keys: string[]): unknown => { for (const k of keys) if (o && o[k] !== undefined) return o[k]; return undefined; };

/** GET /space → anchors: {"P14":[0,0], …}, w, h, anchor_z, tag_z */
export async function getSpace(): Promise<Space> {
  const j = await call('/space');
  const anchors: Record<string, [number, number]> = {};
  const a = j?.anchors ?? {};
  if (Array.isArray(a)) for (const x of a) { if (x?.id) anchors[String(x.id)] = [num(x.x) ?? 0, num(x.y) ?? 0]; }
  else for (const [id, xy] of Object.entries(a)) {
    if (Array.isArray(xy)) anchors[id] = [num(xy[0]) ?? 0, num(xy[1]) ?? 0];
    else if (xy && typeof xy === 'object') anchors[id] = [num((xy as any).x) ?? 0, num((xy as any).y) ?? 0];
  }
  return { anchors, w: num(j?.w), h: num(j?.h), anchorZ: num(pick(j, 'anchor_z', 'anchorZ')), tagZ: num(pick(j, 'tag_z', 'tagZ')), raw: j };
}

/** POST /calib/mark {"tag","anchor","dur_s"} → {"ok":true,"until":<epoch s>} */
export async function calibMark(tag: string, anchor: string, durS: number): Promise<{ untilMs: number }> {
  const j = await call('/calib/mark', { tag, anchor, dur_s: durS });
  const until = num(j?.until);
  // `until` is epoch seconds per the memo; tolerate ms. Fall back to the phone clock.
  const untilMs = until === null ? Date.now() + durS * 1000 : until > 1e12 ? until : until * 1000;
  return { untilMs };
}

/** GET /calib → per-anchor {n, done}, offsets, error before/after */
export async function getCalib(): Promise<Calib> {
  const j = await call('/calib');
  const anchors: Record<string, CalibAnchor> = {};
  const src = pick(j, 'anchors', 'per_anchor', 'by_anchor') ?? {};
  const offsets = pick(j, 'offsets', 'offset_cm', 'offsets_cm') as any;
  const put = (id: string, x: any) => {
    anchors[id] = {
      n: num(pick(x, 'n', 'count', 'samples')) ?? 0,
      done: !!pick(x, 'done', 'complete'),
      offsetCm: num(pick(x, 'offset_cm', 'offset', 'off_cm')) ?? (offsets && typeof offsets === 'object' ? num(offsets[id]) : null),
      raw: x,
    };
  };
  if (Array.isArray(src)) for (const x of src) { if (x?.id ?? x?.anchor) put(String(x.id ?? x.anchor), x); }
  else for (const [id, x] of Object.entries(src as Record<string, any>)) put(id, x);
  const err = pick(j, 'error', 'err', 'pos_error', 'position_error') as any;
  const errBeforeM = num(pick(j, 'err_before_m', 'before_m', 'err_before')) ?? (err ? num(pick(err, 'before_m', 'before')) : null);
  const errAfterM = num(pick(j, 'err_after_m', 'after_m', 'err_after')) ?? (err ? num(pick(err, 'after_m', 'after')) : null);
  const solved = !!pick(j, 'solved', 'applied') || Object.values(anchors).some((a) => a.offsetCm !== null);
  return { anchors, errBeforeM, errAfterM, solved, raw: j };
}

/** POST /calib/solve → computes and stores per-anchor offsets (cm) and the error before/after */
export async function calibSolve(): Promise<Calib> {
  const j = await call('/calib/solve', {});
  // The solve reply may already carry the result; re-read /calib for the canonical shape.
  try { return await getCalib(); } catch { return { anchors: {}, errBeforeM: num(j?.err_before_m), errAfterM: num(j?.err_after_m), solved: true, raw: j }; }
}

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
