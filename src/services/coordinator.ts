// Glue between a link's events and the store / notifications / map. One coordinator per link.
import { LinkEvents } from '../ble/link';
import { useStore } from '../store/useStore';
import { notify } from './notifications';
import { positionForPin, posVerb } from './location';
import { connections } from '../ble/connection';
import { parseAL, parsePos, parseRB, parseSos, parseTx, TxProbe } from '../protocol/l1';
import { splitSenderPrefix } from '../protocol/mesh';
import { haversineM } from '../protocol/geo';
import { AlertItem, ChatMessage, RxSample } from '../store/types';
import { RxInfo } from '../protocol/mesh';
import { deadman } from './deadman';
import { recordFootprint } from './footprint';
import { proximity } from './proximity';

let msgSeq = 0;
const newId = (p: string) => `${p}-${Date.now()}-${++msgSeq}`;

const GATEWAY_POS_REFRESH_MS = 60_000;
const lastGatewayFix = new Map<string, number>();
/**
 * A node that is talking to us over BLE is within ~10 m of the phone: its position IS the
 * phone's position. Record it while connected; the last record after a disconnect is where
 * the node was left (for the vehicle pager, the parking spot).
 */
export async function trackGatewayPosition(deviceId: string, selfNodeId: string | null, force = false): Promise<void> {
  const now = Date.now();
  if (!force && now - (lastGatewayFix.get(deviceId) ?? 0) < GATEWAY_POS_REFRESH_MS) return;
  lastGatewayFix.set(deviceId, now);
  const pos = await positionForPin();
  if (!pos) return;
  const st = useStore.getState();
  st.setDevicePos(deviceId, pos, selfNodeId);
  // The node is where the phone is: hand it the fix so it can beacon !POS (if the user allows)
  if (st.settings.sharePosition && st.links[deviceId]?.vehicle?.hello?.pos) {
    try { await connections.link(deviceId)?.command(posVerb(pos)); } catch { /* best effort */ }
  }
}

/** Distress / status preset: one !POS right now, regardless of the sharing switch — the user pressed it. */
export async function sharePositionNow(deviceId: string): Promise<PhoneFixOrNull> {
  const pos = await positionForPin();
  if (!pos) return null;
  if (useStore.getState().links[deviceId]?.vehicle?.hello?.pos) {
    try { await connections.link(deviceId)?.command(posVerb(pos, true)); } catch { /* best effort */ }
  }
  return pos;
}
type PhoneFixOrNull = Awaited<ReturnType<typeof positionForPin>>;

/** File a received !TX probe as a packet-log row (only while a run is active). */
async function fileProbe(deviceId: string, probe: TxProbe, info: RxInfo & { ageS?: number }, partial: boolean): Promise<void> {
  const S = useStore.getState;
  const at = info.ageS ? Date.now() - info.ageS * 1000 : Date.now();
  S().log({ via: deviceId, cls: 'L1', text: `${info.src} !TX ${probe.run} #${probe.seq}${partial ? ' (잘림)' : ''}`, hidden: true });
  proximity.onFrame(info.src, info.rssi, info.ageS ?? 0);
  if (!S().activeRunId) return;
  const pos = await positionForPin();
  const txLat = probe.lat; const txLon = probe.lon;
  const rxLat = pos?.lat ?? null; const rxLon = pos?.lon ?? null;
  const distM = txLat !== null && txLon !== null && rxLat !== null && rxLon !== null ? Math.round(haversineM(txLat, txLon, rxLat, rxLon)) : null;
  const s: RxSample = {
    run: probe.run, seq: probe.seq, txTs: probe.ts ?? 0, rxAt: at, rssi: info.rssi, snr: info.snr, hops: info.hops,
    txLat, txLon, rxLat, rxLon, distM, via: deviceId, ...(partial ? { partial: true } : {}),
  };
  const r = S().addRx(s);
  if (r === 'dup') S().log({ via: deviceId, cls: 'dup', text: `!TX ${probe.run} #${probe.seq} 중복`, hidden: true });
}

export function makeLinkEvents(deviceId: string, linkName: () => string, selfNodeIdOf: () => string | null = () => null): LinkEvents {
  const S = () => useStore.getState();

  const pinNode = async (id: string) => {
    if (!S().settings.pinNewNodes) return;
    const pos = await positionForPin();
    if (pos) S().setNodeLocation(id, pos.lat, pos.lon, 'phone');
  };

  return {
    log: (cls, text, hidden = false) => S().log({ via: deviceId, cls, text, hidden }),

    nodeTouch: (id, p) => {
      void deadman.linkAlive(deviceId, linkName());
      const at = p.ageS ? Date.now() - p.ageS * 1000 : Date.now();
      const { isNew, cameBack, stale } = S().upsertNode({
        id, via: deviceId, at, name: p.name, lastType: p.lastType, infoType: p.infoType, info: p.info,
        rssi: p.rssi, snr: p.snr, peerRssi: p.peerRssi, hops: p.hops, framesAbs: p.framesAbs,
        framesDelta: p.framesDelta, firstSeenHint: p.ageS ? at : undefined,
      });
      const node = S().nodes[id];
      if (!node) return;
      if (isNew) {
        notify.newNode(node, linkName());
        if (!stale) void pinNode(id); // an old table row was not heard *here*
      } else if (cameBack) {
        notify.nodeBack(node);
      }
      void deadman.nodesChanged();
      void recordFootprint(id, p.hops ?? -1, p.lastType ?? '', deviceId, p.ageS ?? 0);
      proximity.onFrame(id, p.rssi, p.ageS ?? 0);
      // a router beacon carries its own position — the one case we pin something other than ourselves
      if (p.infoType === 'RB' && p.info) {
        const rb = parseRB(p.info);
        if (rb.lat !== null && rb.lon !== null) S().setNodeLocation(id, rb.lat, rb.lon, 'beacon');
      }
      // a node that says where it is (!POS, v1.24) overrides the "where I heard it" guess
      if (p.infoType === 'POS' && p.info) {
        const ps = parsePos(p.info);
        if (ps && ps.lat !== null && ps.lon !== null) S().setNodeLocation(id, ps.lat, ps.lon, 'pos');
      }
    },

    message: (text, info) => {
      // PROTOCOL §5 migration leftovers: the ME25LS02 anchors still put their CS report on
      // the air as a BARE line ("CS ifft=… ps=… rtt=… peer=P12", the edge router's regex
      // wants it that way) and a node without the grandfather list hands it to us as chat.
      // It is telemetry: file it on the node, show it in the console, never in the chat.
      const sys = text.match(/^(CS|SYS)[ \t](.*)$/s);
      if (sys) {
        S().log({ via: deviceId, cls: 'L1', text: `${info.src} ${text}`, hidden: sys[1] === 'CS' });
        const peer = /peer=([A-Z][0-9A-F]{2})/.exec(text)?.[1];
        S().upsertNode({ id: info.src, via: deviceId, lastType: sys[1], infoType: sys[1], info: `${info.src}\t${sys[2]}`, hops: info.hops });
        if (peer) S().upsertNode({ id: peer, via: deviceId, lastType: 'CSPEER', hops: -1, framesDelta: 0 });
        void deadman.nodesChanged();
        return;
      }
      const { name, body } = splitSenderPrefix(text);
      const at = info.ageS ? Date.now() - info.ageS * 1000 : Date.now();
      // Field-test probe: an L1-shaped "!TX" line travelling as a chat body (see runner.ts for
      // why). Never chat; a packet-log row while a run is active, a console line otherwise.
      // A pager replays recent history on reconnect, so a BLE gap during a run is filled in
      // here too (age > 0, addRx dedups the replay against what we already hold).
      if (body.startsWith('!TX\t') || body === '!TX') {
        const probe = parseTx(body.slice(4));
        if (!probe) { S().log({ via: deviceId, cls: 'err', text: `!TX 파싱 실패 (${info.src}): ${body.slice(0, 80)}`, hidden: false }); return; }
        void fileProbe(deviceId, probe, info, info.partial);
        return;
      }
      const m: ChatMessage = {
        id: newId('rx'), dir: 'rx', from: info.src, fromName: name, text: body, rssi: info.rssi, snr: info.snr,
        hops: info.hops, at, partial: info.partial, pending: false, via: deviceId,
        ...(info.mid ? { kind: 'amsg' as const, mid: info.mid, dst: info.dst } : {}),
      };
      // history replayed by the pager on reconnect: keep it, but don't re-notify
      const dup = S().messages.some((x) => x.dir === 'rx' && x.from === m.from && x.text === m.text && Math.abs(x.at - m.at) < 90_000);
      if (dup) return;
      S().addMessage(m);
      if (!info.ageS) notify.chat(name ? `${name} (${info.src})` : info.src, body);
    },

    l1: (type, args, info) => {
      if (type === 'TX') {
        const probe = parseTx(args);
        if (probe) void fileProbe(deviceId, probe, info, false);
        return;
      }
      if (type === 'SOS') {
        const c = parseSos(args);
        if (!c) return;
        const at = info.ageS ? Date.now() - info.ageS * 1000 : Date.now();
        const prev = S().sosCalls.find((x) => x.from === c.id && x.alarm === c.alarm);
        const isNew = S().upsertSos({ from: c.id, alarm: c.alarm, lat: c.lat, lon: c.lon, batt: c.batt, text: c.text, rssi: info.rssi, snr: info.snr, hops: info.hops, via: deviceId, at });
        S().log({ via: deviceId, cls: 'L1', text: `🆘 !SOS ${c.id}/${c.alarm} ${c.text}${c.lat !== null ? ` @${c.lat},${c.lon}` : ''} batt ${c.batt ?? '-'}%`, hidden: false });
        S().upsertNode({ id: c.id, via: deviceId, at, lastType: 'SOS', hops: info.hops, rssi: info.rssi, snr: info.snr });
        if (c.lat !== null && c.lon !== null) S().setNodeLocation(c.id, c.lat, c.lon, 'pos');
        // notify on a new call, or when a call returns after 10 min of silence — not on every 60 s copy
        if (!info.ageS && (isNew || !prev || at - prev.lastAt > 600_000)) {
          notify.sos(c.id, c.text, c.lat !== null && c.lon !== null ? `${c.lat.toFixed(5)}, ${c.lon!.toFixed(5)}` : null);
        }
        return;
      }
      if (type !== 'AL') return;
      const al = parseAL(args);
      const at = info.ageS ? Date.now() - info.ageS * 1000 : Date.now();
      const a: AlertItem = {
        id: al.alertId || newId('al'), from: info.src, mtype: al.mtype, sev: al.sev, area: al.area, expMin: al.expMin,
        ref: al.ref, text: al.text, at, via: deviceId, cleared: false,
      };
      const known = S().alerts.find((x) => x.id === a.id && x.mtype === a.mtype);
      S().addAlert(a);
      if (!known && !info.ageS) notify.alert(a);
    },

    txDone: () => S().markSent(deviceId, 'lora'),
    statusChanged: () => {
      void deadman.linkAlive(deviceId, linkName());
      void trackGatewayPosition(deviceId, selfNodeIdOf());
    },
  };
}
