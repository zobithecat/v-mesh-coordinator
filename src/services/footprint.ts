// Coverage footprint: where the phone was when a node's frame was heard, per node, forever.
// A sample is kept only when the phone has moved ≥ 50 m or ≥ 5 min passed since the last
// sample for that node, so a desk produces one dot a day and a drive one dot per block.
// Relayed frames count too (the user wants reach, not radio physics); `hops` is recorded
// so the map can still tell direct from relayed.
import { positionForPin } from './location';
import { useStore } from '../store/useStore';
import { FootSample } from '../store/types';
import { haversineM, fmtDist } from '../protocol/geo';
export { haversineM, fmtDist };

export const FOOT_MIN_MOVE_M = 50;
export const FOOT_MIN_GAP_MS = 5 * 60_000;
export const FOOT_MAX_PER_NODE = 600;
/** During a field-test run every frame is a sample (no distance / time thinning), with a higher cap. */
export const FOOT_MAX_PER_NODE_RUN = 3000;

const inflight = new Set<string>();

/** Called on every frame from a node. Cheap when nothing changed; one position lookup otherwise. */
export async function recordFootprint(nodeId: string, hops: number, type: string, via: string, ageS = 0): Promise<void> {
  if (ageS > 60) return; // a replayed history row was not heard *here*
  const st = useStore.getState();
  if (Object.values(st.devices).some((d) => d.selfNodeId === nodeId)) return; // the gateway rides with the phone
  const inRun = !!st.activeRunId;
  const prev = st.footprints[nodeId];
  const last = prev && prev.length ? prev[prev.length - 1] : null;
  const now = Date.now();
  if (last && now - last.at < (inRun ? 1000 : 15_000)) return; // never more than one lookup per 15 s per node (1 s in a run)
  if (inflight.has(nodeId)) return;
  inflight.add(nodeId);
  try {
    const pos = await positionForPin();
    if (!pos) return;
    if (last && !inRun) {
      const moved = haversineM(last.lat, last.lon, pos.lat, pos.lon);
      if (moved < FOOT_MIN_MOVE_M && now - last.at < FOOT_MIN_GAP_MS) {
        // same spot, recently: just note that we are still hearing it here
        useStore.getState().touchFootprint(nodeId, now, hops);
        return;
      }
    }
    const sample: FootSample = { at: now, lat: pos.lat, lon: pos.lon, hops, type, via };
    useStore.getState().addFootprint(nodeId, sample, inRun ? FOOT_MAX_PER_NODE_RUN : FOOT_MAX_PER_NODE);
  } finally {
    inflight.delete(nodeId);
  }
}

export interface FootStats {
  count: number;
  direct: number;
  first: FootSample | null;
  last: FootSample | null;
  farthestM: number; // from `origin` if given, else from the first sample
  farthest: FootSample | null;
}

export function footStats(samples: FootSample[] | undefined, origin: { lat: number; lon: number } | null): FootStats {
  if (!samples || samples.length === 0) return { count: 0, direct: 0, first: null, last: null, farthestM: 0, farthest: null };
  const o = origin ?? { lat: samples[0].lat, lon: samples[0].lon };
  let farthest = samples[0];
  let farthestM = 0;
  for (const s of samples) {
    const d = haversineM(o.lat, o.lon, s.lat, s.lon);
    if (d > farthestM) { farthestM = d; farthest = s; }
  }
  return {
    count: samples.length,
    direct: samples.filter((s) => s.hops === 0).length,
    first: samples[0],
    last: samples[samples.length - 1],
    farthestM,
    farthest,
  };
}


/** CSV of every sample, one row each; node name and gateway name resolved at export time. */
export function footprintsCsv(onlyNode?: string): string {
  const st = useStore.getState();
  const esc = (v: string | number | null | undefined) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const rows = ['node_id,node_name,time_iso,time_epoch_ms,lat,lon,hops,frame_type,via_device,via_device_name,last_heard_here_iso,frames_here'];
  const ids = onlyNode ? [onlyNode] : Object.keys(st.footprints).sort();
  for (const id of ids) {
    const name = st.nodes[id]?.name ?? '';
    for (const s of st.footprints[id] ?? []) {
      rows.push([
        id, esc(name), new Date(s.at).toISOString(), s.at, s.lat.toFixed(6), s.lon.toFixed(6), s.hops, esc(s.type),
        s.via, esc(st.devices[s.via]?.name ?? ''), s.lastAt ? new Date(s.lastAt).toISOString() : '', s.n ?? 1,
      ].join(','));
    }
  }
  return rows.join('\n') + '\n';
}
