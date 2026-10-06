import { TDeckStatus } from '../store/types';

/** Parse the T-Deck gateway status line: "rssi=-61 snr=9.5 home=P10 txq=0 ok=12 bad=0 noise=3 mtu=185". */
export function parseTDeckStatus(raw: string): TDeckStatus {
  const kv: Record<string, string> = {};
  raw.split(/\s+/).forEach((tok) => {
    const i = tok.indexOf('=');
    if (i > 0) kv[tok.slice(0, i)] = tok.slice(i + 1);
  });
  const n = (k: string) => (kv[k] !== undefined && kv[k] !== '-' && Number.isFinite(Number(kv[k])) ? Number(kv[k]) : null);
  return {
    raw, rssi: n('rssi'), snr: n('snr'), home: kv.home && kv.home !== '-' ? kv.home : null,
    txq: n('txq'), ok: n('ok'), bad: n('bad'), noise: n('noise'), mtu: n('mtu'), at: Date.now(),
  };
}
