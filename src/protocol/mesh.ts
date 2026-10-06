// MeshEngine — the phone-side PROTOCOL.md endpoint used on the T-Deck gateway path, where
// the phone sees raw envelopes. Classifies L0/L1/L2 (§5), dedups (§7), reassembles chat
// frames per envelope src with an idle timer (§5 v1.19) and maintains a discovery table.
import { parseEnvelope, hopsFor, Envelope } from './envelope';
import { DedupRing } from './dedup';
import { parseL1, INFO_TYPES, splitTabs } from './l1';

export const FRAME_IDLE_MS = 20_000; // §5 v1.19: 20–30 s recommended
export const LINE_MAX_BYTES = 60;

export interface RxInfo {
  src: string;
  rssi: number | null; // the gateway does not expose per-frame RSSI; null on this path
  snr: number | null;
  ttl: number;
  hops: number; // 0 direct, 1, 2, -1 unknown
}

export interface MeshEvents {
  /** Every valid, non-duplicate envelope (for the console). */
  onFrame?: (env: Envelope, cls: 'L0' | 'L1' | 'L2' | 'bare', hidden: boolean) => void;
  onNodeTouch?: (id: string, patch: NodeTouch) => void;
  onMessage?: (text: string, info: RxInfo, partial: boolean) => void;
  onL1?: (type: string, args: string, info: RxInfo) => void;
  onPing?: (seq: number, id: string, dst: string | null, info: RxInfo) => void;
  onPong?: (seq: number, id: string, info: RxInfo) => void;
  onCorrupt?: (raw: string) => void;
  onDuplicate?: (env: Envelope) => void;
}

export interface NodeTouch {
  lastType: string;
  hops: number;
  ttl: number;
  name?: string;
  peerRssi?: number;
  infoType?: string;
  info?: string;
}

interface OpenFrame {
  chunks: string[];
  lastMs: number;
  info: RxInfo;
}

export class MeshEngine {
  private dedup = new DedupRing(256);
  private frames = new Map<string, OpenFrame>();
  stats = { ok: 0, dup: 0, bad: 0 };

  constructor(private ev: MeshEvents, private now: () => number = Date.now) {}

  /** Feed one raw line as received from the gateway (one notification = one line). */
  feed(raw: string): void {
    const env = parseEnvelope(raw);
    if (!env) {
      this.stats.bad++;
      this.ev.onCorrupt?.(raw);
      return;
    }
    if (this.dedup.seen(env.src, env.pktid)) {
      this.stats.dup++;
      this.ev.onDuplicate?.(env);
      return;
    }
    this.stats.ok++;
    this.dispatch(env);
  }

  /** Call periodically (≥ every few seconds) so idle frames expire even in silence. */
  tick(): void {
    const t = this.now();
    for (const [src, f] of this.frames) {
      if (t - f.lastMs > FRAME_IDLE_MS) {
        this.frames.delete(src);
        this.deliver(f, true);
      }
    }
  }

  private info(env: Envelope, type: string): RxInfo {
    return { src: env.src, rssi: null, snr: null, ttl: env.ttl, hops: hopsFor(type, env.ttl) };
  }

  private dispatch(env: Envelope): void {
    const line = env.payload;
    const open = this.frames.get(env.src);

    // L1 is dispatched out-of-band even inside an open frame and must not touch frame state.
    if (line.startsWith('!') && !line.startsWith('!!')) {
      const l1 = parseL1(line);
      if (!l1) { this.ev.onFrame?.(env, 'bare', true); return; }
      const info = this.info(env, l1.type);
      const touch: NodeTouch = { lastType: l1.type, hops: info.hops, ttl: env.ttl };
      if (INFO_TYPES.has(l1.type)) { touch.infoType = l1.type; touch.info = l1.args; }
      this.ev.onNodeTouch?.(env.src, touch);
      this.ev.onFrame?.(env, 'L1', false);
      this.ev.onL1?.(l1.type, l1.args, info);
      return;
    }

    // Open frame for this sender: class checks run AFTER frame accumulation (§5 v1.8).
    if (open) {
      open.lastMs = this.now();
      if (line === '[EOF]') {
        this.frames.delete(env.src);
        this.ev.onFrame?.(env, 'L2', false);
        this.deliver(open, false);
        return;
      }
      if (line === '[SOF]') {
        // a new frame from the same sender before [EOF]: deliver the old one as partial
        this.frames.delete(env.src);
        this.deliver(open, true);
        this.frames.set(env.src, { chunks: [], lastMs: this.now(), info: this.info(env, 'TEXT') });
        this.ev.onFrame?.(env, 'L2', false);
        return;
      }
      open.chunks.push(line.startsWith('!!') ? line.slice(1) : line);
      this.ev.onFrame?.(env, 'L2', false);
      return;
    }

    if (line === '[SOF]') {
      this.frames.set(env.src, { chunks: [], lastMs: this.now(), info: this.info(env, 'TEXT') });
      this.ev.onNodeTouch?.(env.src, { lastType: 'TEXT', hops: hopsFor('TEXT', env.ttl), ttl: env.ttl });
      this.ev.onFrame?.(env, 'L2', false);
      return;
    }
    if (line === '[EOF]') { this.ev.onFrame?.(env, 'L2', true); return; } // orphan EOF

    // L0
    if (line === 'HB' || line.startsWith('HB\t')) {
      const f = splitTabs(line, 2);
      const info = this.info(env, 'HB');
      const touch: NodeTouch = { lastType: 'HB', hops: info.hops, ttl: env.ttl };
      if (f[1]) touch.name = f[1];
      if (f[2] && f[2].startsWith('rssi=')) {
        const v = Number(f[2].slice(5));
        if (Number.isFinite(v)) touch.peerRssi = v;
      }
      this.ev.onNodeTouch?.(env.src, touch);
      this.ev.onFrame?.(env, 'L0', true);
      return;
    }
    if (line.startsWith('PING\t')) {
      const f = splitTabs(line, 3);
      const info = this.info(env, 'PING');
      this.ev.onNodeTouch?.(env.src, { lastType: 'PING', hops: info.hops, ttl: env.ttl });
      this.ev.onFrame?.(env, 'L0', false);
      this.ev.onPing?.(Number(f[1]), f[2] ?? '', f[3] ?? null, info);
      return;
    }
    if (line.startsWith('PONG\t')) {
      const f = splitTabs(line, 2);
      const info = this.info(env, 'PONG');
      this.ev.onNodeTouch?.(env.src, { lastType: 'PONG', hops: info.hops, ttl: env.ttl });
      this.ev.onFrame?.(env, 'L0', false);
      this.ev.onPong?.(Number(f[1]), f[2] ?? '', info);
      return;
    }

    // Bare line outside a frame (grandfathered CS/SYS telemetry, or a chunk whose [SOF] was lost).
    this.ev.onNodeTouch?.(env.src, { lastType: 'BARE', hops: hopsFor('TEXT', env.ttl), ttl: env.ttl });
    this.ev.onFrame?.(env, 'bare', true);
  }

  private deliver(f: OpenFrame, partial: boolean): void {
    if (f.chunks.length === 0 && partial) return; // [SOF] alone, nothing to show
    const text = f.chunks.join('').split('[NL]').join('\n');
    this.ev.onMessage?.(text, f.info, partial);
  }
}

/** Chat body as sent by T-Deck / pager: "[<display id>] text". */
export function splitSenderPrefix(text: string): { name: string | null; body: string } {
  const m = text.match(/^\[([^\]\n]{1,24})\]\s?([\s\S]*)$/);
  if (!m) return { name: null, body: text };
  return { name: m[1], body: m[2] };
}

const enc = new TextEncoder();
export const utf8Len = (s: string): number => enc.encode(s).length;

/** Cut on a character boundary so the UTF-8 byte length is ≤ max (like the firmware). */
export function utf8Truncate(s: string, max: number): string {
  let out = s;
  while (out.length && utf8Len(out) > max) out = out.slice(0, -1);
  return out;
}
