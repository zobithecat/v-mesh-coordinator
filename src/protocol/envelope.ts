// PROTOCOL.md §4 — wire envelope  R|<src>|<pktid>|<ttl>|<original-line>
// Split on the first four '|' only; the 5th field is opaque and copied verbatim.

export const RELAY_TTL_LOCAL = 1;
export const RELAY_TTL_MESH = 3;

export interface Envelope {
  src: string;
  pktid: number;
  ttl: number;
  payload: string;
}

const SRC_RE = /^[A-Z][0-9A-F]{2}$/;

/** §4 line terminator: receivers strip trailing CR/LF/NUL before parsing. */
export function stripTerminator(line: string): string {
  let end = line.length;
  while (end > 0) {
    const c = line.charCodeAt(end - 1);
    if (c === 0x0a || c === 0x0d || c === 0x00) end--;
    else break;
  }
  return end === line.length ? line : line.slice(0, end);
}

/** Returns null when the frame is not a grammatically valid envelope (§4 validation, §9). */
export function parseEnvelope(raw: string): Envelope | null {
  const line = stripTerminator(raw);
  if (!line.startsWith('R|')) return null;
  const p1 = line.indexOf('|', 2);
  const p2 = p1 < 0 ? -1 : line.indexOf('|', p1 + 1);
  const p3 = p2 < 0 ? -1 : line.indexOf('|', p2 + 1);
  if (p1 < 0 || p2 < 0 || p3 < 0) return null;
  const src = line.slice(2, p1);
  const pktStr = line.slice(p1 + 1, p2);
  const ttlStr = line.slice(p2 + 1, p3);
  if (!SRC_RE.test(src)) return null;
  if (!/^\d+$/.test(pktStr) || !/^\d+$/.test(ttlStr)) return null;
  const ttl = Number(ttlStr);
  if (ttl < 1 || ttl > RELAY_TTL_MESH) return null;
  return { src, pktid: Number(pktStr), ttl, payload: line.slice(p3 + 1) };
}

/** Types that originate at ttl=1 by design: a hop count is meaningless for them (§10). */
const TTL1_TYPES = new Set(['HB', 'RB', 'RS']);

/**
 * §10 hop arithmetic: hops = RELAY_TTL_MESH − ttl, valid only for types that start at 3.
 * `type` is the L0 token or the L1 type without '!'. Returns -1 for unknown.
 */
export function hopsFor(type: string, ttl: number): number {
  if (TTL1_TYPES.has(type)) return ttl === 1 ? 0 : -1;
  return RELAY_TTL_MESH - ttl;
}
