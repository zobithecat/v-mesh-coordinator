// Field-test arithmetic over a run's packet log. Pure TS, no RN imports — host-testable.
// Every time is an integer epoch ms, every distance comes from geo.ts (not here).

export interface RxLike { run: string; seq: number; rxAt: number }
export interface MarkerLike { run: string; at: number; kind: 'relay_off' | 'relay_on' | 'recovered' | 'note'; text?: string }

export interface PdrResult {
  received: number; // distinct seqs 1..expected that arrived
  expected: number;
  pdr: number; // 0..1, 0 when expected is 0
  missing: number[]; // ascending
  dupes: number; // samples beyond the first for a seq (LoRa dedup missed, or a relay copy)
  extra: number; // seqs outside 1..expected (sender went past the plan, or a stale run id)
}

/** Packet delivery ratio for `run`: distinct seqs in 1..expectedCount over expectedCount. */
export function pdr(run: string, samples: RxLike[], expectedCount: number): PdrResult {
  const expected = Math.max(0, Math.floor(expectedCount));
  const seen = new Map<number, number>();
  for (const s of samples) {
    if (s.run !== run) continue;
    seen.set(s.seq, (seen.get(s.seq) ?? 0) + 1);
  }
  let received = 0; let dupes = 0; let extra = 0;
  const missing: number[] = [];
  for (const [seq, n] of seen) {
    if (seq >= 1 && seq <= expected) received++; else extra++;
    dupes += n - 1;
  }
  for (let i = 1; i <= expected; i++) if (!seen.has(i)) missing.push(i);
  return { received, expected, pdr: expected ? received / expected : 0, missing, dupes, extra };
}

/**
 * Self-healing time per outage: for every `relay_off` marker, the first thing that proves the
 * path is back — a `recovered` marker if the operator pressed one, else the first packet
 * received after the marker — minus the marker time. Outages with nothing after them (yet)
 * are left out. An outage ends at the next `relay_off`.
 */
export function recoveryTimes(run: string, markers: MarkerLike[], samples: RxLike[]): number[] {
  const offs = markers.filter((m) => m.run === run && m.kind === 'relay_off').map((m) => m.at).sort((a, b) => a - b);
  const recs = markers.filter((m) => m.run === run && m.kind === 'recovered').map((m) => m.at).sort((a, b) => a - b);
  const rx = samples.filter((s) => s.run === run).map((s) => s.rxAt).sort((a, b) => a - b);
  const out: number[] = [];
  for (let i = 0; i < offs.length; i++) {
    const at = offs[i];
    const end = i + 1 < offs.length ? offs[i + 1] : Number.POSITIVE_INFINITY;
    const rec = recs.find((r) => r > at && r < end);
    if (rec !== undefined) { out.push(rec - at); continue; }
    const first = rx.find((r) => r > at && r < end);
    if (first !== undefined) out.push(first - at);
  }
  return out;
}

/**
 * PDR over the window this receiver actually covered: first received seq … last received seq.
 * An observer that started late or stopped early is not charged for the probes it could not
 * have heard; what it is charged for is every gap between its first and last.
 */
export function pdrWindow(run: string, samples: RxLike[]): PdrResult & { from: number; to: number } {
  const seqs = samples.filter((s) => s.run === run).map((s) => s.seq);
  if (seqs.length === 0) return { ...pdr(run, [], 0), from: 0, to: 0 };
  const from = Math.min(...seqs); const to = Math.max(...seqs);
  const shifted = samples.filter((s) => s.run === run).map((s) => ({ ...s, seq: s.seq - from + 1 }));
  const r = pdr(run, shifted, to - from + 1);
  return { ...r, missing: r.missing.map((m) => m + from - 1), from, to };
}

export function recoveryStats(times: number[]): { n: number; meanMs: number | null; maxMs: number | null } {
  if (times.length === 0) return { n: 0, meanMs: null, maxMs: null };
  const sum = times.reduce((a, b) => a + b, 0);
  return { n: times.length, meanMs: Math.round(sum / times.length), maxMs: Math.max(...times) };
}
