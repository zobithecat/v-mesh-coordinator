import { Subscription } from 'react-native-ble-plx';
import { bleManager } from './manager';
import { NUS_RX, NUS_SVC, NUS_TX } from './uuids';
import { b64ToBytes, bytesToB64, utf8Encode, Utf8Stream } from './codec';
import { LinkEvents, MeshLink } from './link';
import { useStore } from '../store/useStore';
import { CsVisit, ProfileEvent, RngTest, VehicleHello, VehicleStatus, TrackLink, TrackTurn } from '../store/types';
import { notify } from '../services/notifications';
import { hopsFor } from '../protocol/envelope';
import { utf8Truncate } from '../protocol/mesh';

const MAX_MSG_BYTES = 480;
const WRITE_CHUNK = 100;
/** Link monitor: one node-side `PING` test holds this many seqs; the app chains tests until stopped. */
const MON_BATCH = 30;
const MON_ROWS_CAP = 360; // 1 h at 10 s
const MON_LOST_AFTER = 3; // consecutive misses → "link lost"
/** Monitors the user turned on, by deviceId — survives a BLE drop so the next hello restarts it. */
const monitorWanted = new Map<string, { dst: string; cadenceS: number }>();

interface PendingNodes { n: number; list: any[] }

export class VehicleLink implements MeshLink {
  readonly kind = 'vehicle' as const;
  readonly chatMaxBytes = MAX_MSG_BYTES;
  get selfNodeId(): string | null { return this.hello?.id ?? null; }
  private subs: Subscription[] = [];
  private closed = false;
  private dec = new Utf8Stream();
  private lineBuf = '';
  private writing: Promise<void> = Promise.resolve();
  private pendingNodes: PendingNodes | null = null;
  private hello: VehicleHello | null = null;
  private beaconCount = 0;
  private lastBeacon: string | null = null;
  private lastCs: CsVisit | null = null;
  private csVisits: CsVisit[] = [];
  private trk: Record<string, TrackLink> = {}; // track build: per-anchor link stats
  private trkTurn: TrackTurn | null = null;
  private lastCfg: Record<string, unknown> | null = null;
  private rng: RngTest | null = null;
  private lastProfile: ProfileEvent | null = null;

  constructor(readonly deviceId: string, private ev: LinkEvents) {}

  async open(): Promise<void> {
    this.lineBuf = '';
    this.dec = new Utf8Stream();
    this.subs.push(
      bleManager.monitorCharacteristicForDevice(this.deviceId, NUS_SVC, NUS_TX, (err, ch) => {
        if (err) { if (!this.closed) this.ev.log('err', `NUS 구독 오류: ${err.message}`); return; }
        if (!ch?.value) return;
        this.lineBuf += this.dec.decode(b64ToBytes(ch.value));
        let nl: number;
        while ((nl = this.lineBuf.indexOf('\n')) >= 0) {
          const line = this.lineBuf.slice(0, nl);
          this.lineBuf = this.lineBuf.slice(nl + 1);
          if (!line) continue;
          try { this.handle(JSON.parse(line), line); } catch (e: any) { this.ev.log('err', `JSON 파싱 실패 (${e?.message ?? e}): ${line.slice(0, 200)}`); }
        }
      }),
    );
    // Subscribing is enough: the pager's onSubscribe sets just_ready and the main loop replays
    // hello/status/nodes/history. (A GET here would replay everything twice.)
  }

  close(): void {
    this.closed = true;
    this.clearMonRetry();
    this.subs.forEach((s) => s.remove());
    this.subs = [];
  }

  tick(): void {}

  async sendChat(text: string): Promise<void> {
    let t = text.trim().replace(/\n/g, ' ');
    if (!t) return;
    t = utf8Truncate(t, MAX_MSG_BYTES);
    // BLE v1.6: "@<id> …" and "@cancel …" are the addressed family on the MSG verb; a chat that
    // happens to start that way is escaped with a second '@', which the node strips once.
    if (/^@([A-Z][0-9A-F]{2}|cancel)\s/i.test(t)) t = '@' + t;
    await this.send('MSG ' + t);
  }

  async command(cmd: string): Promise<void> {
    await this.send(cmd);
  }

  /** BLE v1.5 link check: `PING <dst> [n] [cadence_s]`; rows arrive as `t:"rng"`. */
  async startLinkCheck(dst: string, n = 10, cadenceS = 10): Promise<void> {
    monitorWanted.delete(this.deviceId); this.clearMonRetry();
    this.rng = { dst, rows: [], n: 0, okn: 0, total: n, startedAt: Date.now(), running: true, monitor: null };
    this.setVehicle({});
    await this.sendPing(dst, n, cadenceS);
  }
  /**
   * Link monitor: PING `dst` every `cadenceS` until stopped. The node runs one `PING <dst> 30 <cad>`
   * test at a time (BLE v1.5 allows no open-ended n), and the app issues the next batch when the
   * last row of the current one arrives — that row wakes the app on iOS too, so the chain holds in
   * the background as long as BLE is up. A BLE drop ends the node's test; the next hello restarts it.
   */
  async startMonitor(dst: string, cadenceS = 10): Promise<void> {
    monitorWanted.set(this.deviceId, { dst, cadenceS }); this.clearMonRetry();
    this.rng = { dst, rows: [], n: 0, okn: 0, total: MON_BATCH, startedAt: Date.now(), running: true, monitor: { cadenceS, batch: 0, miss: 0, lostAt: null, lastOkAt: null } };
    this.setVehicle({});
    this.ev.log('sys', `링크 감시 시작: ${dst}, ${cadenceS} s마다, 끌 때까지`, false);
    await this.sendPing(dst, MON_BATCH, cadenceS);
  }
  async stopLinkCheck(): Promise<void> {
    const wasMon = monitorWanted.delete(this.deviceId); this.clearMonRetry();
    if (this.rng) { this.rng = { ...this.rng, running: false }; this.setVehicle({}); }
    if (wasMon) this.ev.log('sys', `링크 감시 종료: ${this.rng?.dst ?? '?'} · ${this.rng?.okn ?? 0}/${this.rng?.n ?? 0} 응답`, false);
    await this.send('PING stop');
  }
  private lastPingAt = 0;
  private async sendPing(dst: string, n: number, cadenceS: number): Promise<void> {
    this.lastPingAt = Date.now();
    const cmd = `PING ${dst} ${n} ${cadenceS}`;
    this.ev.log('me', cmd, false); // visible: proves the write left (a failure logs '쓰기 실패')
    await this.send(cmd);
  }
  private monRetry: ReturnType<typeof setTimeout> | null = null;
  private clearMonRetry() { if (this.monRetry) { clearTimeout(this.monRetry); this.monRetry = null; } }
  /** The node refused a monitor PING (busy, unknown verb…): try the batch again after one cadence. */
  private monRetryLater() {
    const w = monitorWanted.get(this.deviceId);
    if (!w || this.monRetry || this.closed) return;
    this.monRetry = setTimeout(() => { this.monRetry = null; if (monitorWanted.has(this.deviceId) && !this.closed) void this.sendPing(w.dst, MON_BATCH, w.cadenceS); }, w.cadenceS * 1000);
  }
  /** After a reconnect (new hello) a wanted monitor is restarted as a fresh batch; rows carry on. */
  private monResume() {
    const w = monitorWanted.get(this.deviceId);
    if (!w || (this.rng?.running && this.rng.monitor)) return; // hello replay mid-batch: nothing to resume
    // A reconnect makes a new VehicleLink; the rows so far live on in the store's link entry.
    const stored = this.rng ?? useStore.getState().links[this.deviceId]?.vehicle?.rng ?? null;
    const prev = stored?.monitor ? stored : null;
    this.rng = prev
      ? { ...prev, dst: w.dst, running: true, monitor: { ...prev.monitor!, cadenceS: w.cadenceS, batch: prev.monitor!.batch + 1 } }
      : { dst: w.dst, rows: [], n: 0, okn: 0, total: MON_BATCH, startedAt: Date.now(), running: true, monitor: { cadenceS: w.cadenceS, batch: 0, miss: 0, lostAt: null, lastOkAt: null } };
    this.setVehicle({});
    this.ev.log('sys', `링크 감시 재개: ${w.dst}`, false);
    void this.sendPing(w.dst, MON_BATCH, w.cadenceS);
  }

  /** Long commands go out as several ≤100 B writes; the pager accumulates until '\n'. Serialized. */
  private send(cmd: string): Promise<void> {
    const bytes = utf8Encode(cmd + '\n');
    const p = this.writing.then(async () => {
      for (let i = 0; i < bytes.length; i += WRITE_CHUNK) {
        const part = bytes.slice(i, i + WRITE_CHUNK);
        await bleManager.writeCharacteristicWithResponseForDevice(this.deviceId, NUS_SVC, NUS_RX, bytesToB64(part));
      }
    });
    this.writing = p.catch((e) => { this.ev.log('err', `쓰기 실패: ${e?.message ?? e}`); });
    return p;
  }

  private setVehicle(p: Partial<{ hello: VehicleHello | null; status: VehicleStatus | null }>) {
    const st = useStore.getState();
    const prev = st.links[this.deviceId]?.vehicle ?? { hello: null, status: null, lastBeacon: null, beaconCount: 0 };
    st.setLink(this.deviceId, {
      vehicle: { ...prev, ...p, lastBeacon: this.lastBeacon, beaconCount: this.beaconCount, lastCs: this.lastCs, csVisits: this.csVisits, lastCfg: this.lastCfg, rng: this.rng, lastProfile: this.lastProfile, trk: this.trk, trkTurn: this.trkTurn },
    });
    this.ev.statusChanged();
  }

  private handle(m: any, raw: string) {
    switch (m.t) {
      case 'hello':
        this.hello = m as VehicleHello;
        this.ev.log('json', raw, true);
        {
          const st0 = useStore.getState();
          const mask = m.kind === 'anchor' || m.kind === 'air' || m.kind === 'mask' || m.kind === 'fan' || (m.kind === undefined && !/^P0[1-9]$/.test(String(m.id)));
          st0.setLink(this.deviceId, { name: `${m.name || (mask ? '마스크 노드' : '차량 페이저')} · ${m.id}` });
          // The persisted device name is what the list shows while disconnected. Keep it the
          // advertised form (PAGER-<id>), not whatever GAP name iOS happened to cache.
          const d = st0.devices[this.deviceId];
          if (d && d.name !== `PAGER-${m.id}`) st0.addDevice({ ...d, name: `PAGER-${m.id}`, selfNodeId: m.id });
        }
        this.setVehicle({ hello: this.hello });
        this.monResume();
        // BLE v1.3: the phone is the node's clock. Once per hello (connect / id change).
        if (m.time) void this.send(`TIME ${Math.floor(Date.now() / 1000)}`).then(() => this.ev.log('sys', '시계 전송 (TIME)', true));
        // the pager itself is a mesh node too
        this.ev.nodeTouch(m.id, { name: m.name || '', lastType: 'HELLO', hops: 0 });
        break;
      case 'st':
        this.setVehicle({ status: { ...(m as VehicleStatus), at: Date.now() } });
        // the pager never hears its own frames, so its liveness is the BLE status cadence itself
        if (this.hello) this.ev.nodeTouch(this.hello.id, { lastType: 'BLE', hops: 0, framesDelta: 0 });
        break;
      case 'nodes':
        this.pendingNodes = { n: m.n, list: [] };
        if (m.n === 0) this.commitNodes();
        break;
      case 'node':
        if (!this.pendingNodes) break;
        this.pendingNodes.list.push(m);
        if (this.pendingNodes.list.length >= this.pendingNodes.n) this.commitNodes();
        break;
      case 'msg': {
        const ageS: number = m.age ?? 0;
        if (m.dir === 'tx') {
          // BLE v1.6: an addressed message's echo carries mid/tries/state and is re-emitted on every change
          if (m.mid !== undefined) {
            useStore.getState().bindAmsg(this.deviceId, String(m.mid), m.tries, m.state === 'acked' || m.state === 'undelivered' ? m.state : 'sent');
            if (m.state === 'acked') this.ev.log('sys', `!MSG #${m.mid} → ${m.dst ?? '?'} 도달 확인 (${m.tries ?? '?'}회)`, true);
            else if (m.state === 'undelivered') this.ev.log('err', `!MSG #${m.mid} → ${m.dst ?? '?'} 미도달 (${m.tries ?? 3}회 송신)`);
            break;
          }
          // our own history on reconnect — shown once as a sent bubble if it is not already there
          if (ageS > 0) this.ev.log('sys', `(기록) 보낸 메시지: ${m.text}`, true);
          break;
        }
        this.ev.message(m.text, {
          src: m.from, rssi: m.rssi ?? null, snr: m.snr ?? null, ttl: m.ttl ?? 3,
          hops: typeof m.hops === 'number' ? m.hops : hopsFor('TEXT', m.ttl ?? 3), partial: !!m.partial, ageS,
          ...(m.mid !== undefined ? { mid: String(m.mid), dst: m.dst } : {}),
        });
        break;
      }
      case 'rng': {
        // BLE v1.5: one row per seq of our own PING test
        const row = {
          seq: Number(m.seq), dst: String(m.dst ?? this.rng?.dst ?? '?'), ok: !!m.ok, late: !!m.late,
          rssi: m.rssi ?? null, snr: m.snr ?? null, prssi: m.prssi ?? null, psnr: m.psnr ?? null,
          hops: typeof m.hops === 'number' ? m.hops : -1, ttl: m.ttl ?? null, rttMs: m.rtt_ms ?? null, at: Date.now(),
        };
        const cur = this.rng ?? { dst: row.dst, rows: [], n: 0, okn: 0, total: 10, startedAt: Date.now(), running: true };
        const line = `PING ${row.dst} #${row.seq}: ${row.ok ? `OK${row.late ? ' (늦음)' : ''} · ${row.rssi ?? '—'} dBm/${row.snr ?? '—'} dB 여기 · ${row.prssi ?? '—'} dBm/${row.psnr ?? '—'} dB 저쪽 · ${row.hops < 0 ? '?' : row.hops}홉 · ${row.rttMs ?? '—'} ms` : '응답 없음'}`;
        const mon = cur.monitor && monitorWanted.has(this.deviceId) ? cur.monitor : null;
        if (!mon) {
          const rows = [...cur.rows.filter((r) => r.seq !== row.seq), row].sort((a, b) => a.seq - b.seq);
          const n = m.n ?? rows.length; const okn = m.okn ?? rows.filter((r) => r.ok).length;
          this.rng = { ...cur, rows, n, okn, running: rows.length < cur.total };
          this.ev.log('sys', line, false);
          this.setVehicle({});
          break;
        }
        // Monitor: seq restarts every batch, so rows key on (batch, seq); counters are cumulative.
        const brow = { ...row, batch: mon.batch };
        const rows = [...cur.rows.filter((r) => !(r.batch === mon.batch && r.seq === row.seq)), brow].slice(-MON_ROWS_CAP);
        const okn = rows.filter((r) => r.ok).length;
        const miss = row.ok ? 0 : mon.miss + 1;
        let lostAt = mon.lostAt;
        const self = this.hello?.id ?? '?';
        if (row.ok && lostAt !== null) {
          lostAt = null;
          this.ev.log('sys', `링크 감시: ${row.dst} 다시 응답 (${row.rssi ?? '—'} dBm)`, false);
          notify.linkMonitor(self, row.dst, true, `${row.rssi ?? '—'} dBm/${row.snr ?? '—'} dB 여기 · ${row.prssi ?? '—'} dBm 저쪽`);
        } else if (!row.ok && lostAt === null && miss >= MON_LOST_AFTER) {
          lostAt = Date.now();
          this.ev.log('err', `링크 감시: ${row.dst} 연속 ${miss}회 응답 없음 (${mon.cadenceS * miss} s)`, false);
          notify.linkMonitor(self, row.dst, false, `연속 ${miss}회 PONG 없음 · 마지막 응답 ${mon.lastOkAt ? new Date(mon.lastOkAt).toLocaleTimeString('ko-KR') : '없음'}`);
        }
        this.rng = { ...cur, rows, n: rows.length, okn, running: true, monitor: { ...mon, miss, lostAt, lastOkAt: row.ok ? row.at : mon.lastOkAt } };
        this.ev.log('sys', line, true); // one line per 10 s — beacon-class, hidden unless "show beacons"
        this.setVehicle({});
        // Last row of this batch → the next batch. (n/okn in the row are per node-side test, unused.)
        if (rows.filter((r) => r.batch === mon.batch).length >= MON_BATCH) {
          this.rng = { ...this.rng, monitor: { ...this.rng.monitor!, batch: mon.batch + 1 } };
          void this.sendPing(row.dst, MON_BATCH, mon.cadenceS);
        }
        break;
      }
      case 'probe': {
        // BLE v1.5: a !TX probe left (tx) or arrived (rx). An rx row is the L1 line, re-dispatched as one.
        if (m.dir === 'tx') { this.ev.log('L1', `(송신) !TX ${m.run} #${m.seq}`, true); break; }
        const f = (v: unknown) => (v === null || v === undefined || v === '' ? '-' : String(v));
        this.ev.l1('TX', `${f(m.run)}\t${f(m.seq)}\t${f(m.ts)}\t${f(m.lat)}\t${f(m.lon)}\t${f(m.pwr)}`, {
          src: String(m.from ?? '?'), rssi: m.rssi ?? null, snr: m.snr ?? null, ttl: m.ttl ?? 3,
          hops: typeof m.hops === 'number' ? m.hops : -1, ageS: m.age ?? 0,
        });
        break;
      }
      case 'sos': {
        const f = (v: unknown) => (v === null || v === undefined || v === '' ? '-' : String(v));
        this.ev.l1('SOS', `${f(m.from)}\t${f(m.alarm)}\t${f(m.lat)}\t${f(m.lon)}\t${f(m.batt)}\t${m.text ?? ''}`, {
          src: String(m.from ?? '?'), rssi: m.rssi ?? null, snr: m.snr ?? null, ttl: m.ttl ?? 3,
          hops: typeof m.hops === 'number' ? m.hops : -1, ageS: m.age ?? 0,
        });
        break;
      }
      case 'profile': {
        const profile = m.profile === 'sos' ? 'sos' : 'normal';
        this.lastProfile = { profile, inS: Number(m.in_s ?? 0), holdMin: m.hold_min ?? null, by: String(m.by ?? '?'), at: Date.now() };
        this.ev.log(profile === 'sos' ? 'err' : 'sys', `PHY 프로파일 → ${profile}${this.lastProfile.inS ? ` (${this.lastProfile.inS}초 뒤)` : ''}${m.hold_min ? ` · ${m.hold_min}분 유지` : ''} · by ${this.lastProfile.by}`);
        if (!this.lastProfile.inS) notify.profile(this.hello?.name || this.hello?.id || this.deviceId, profile, this.lastProfile.by);
        this.setVehicle({});
        break;
      }
      case 'al':
        this.ev.l1('AL', m.args, {
          src: m.from, rssi: m.rssi ?? null, snr: m.snr ?? null, ttl: m.ttl ?? 3,
          hops: typeof m.hops === 'number' ? m.hops : -1, ageS: m.age ?? 0,
        });
        break;
      case 'txdone':
        this.ev.txDone();
        break;
      case 'bcn':
        this.lastBeacon = m.line;
        this.beaconCount = m.n ?? this.beaconCount;
        this.ev.log('L1', `(송신 비콘) ${m.line}`, true);
        this.setVehicle({});
        break;
      case 'pong':
        this.ev.log('sys', `Range PING #${m.seq}에 응답함 (${m.n}회째)${m.from ? ` ← ${m.from}` : ''}${m.rssi !== undefined ? ` · ${m.rssi} dBm/${m.snr ?? '—'} dB` : ''}`);
        break;
      case 'cs':
        // one finished Channel Sounding visit (combo node): peer id + three distance estimates
        // ifft_min (2026-11-05, P11 8108069+): the minimum over the visit's ifft estimates — the direct path. Missing → old firmware.
        this.lastCs = { peer: m.peer ?? '?', ifft: m.ifft ?? null, ps: m.ps ?? null, rtt: m.rtt ?? null, raw: m.raw ?? null, ifftMin: typeof m.ifft_min === 'number' ? m.ifft_min : null, at: Date.now() };
        this.csVisits = [this.lastCs, ...this.csVisits].slice(0, 8);
        // A track build (hello.cs "track") reports 1.5–2 visits a second across four anchors: like `st`,
        // those do not go to the console at all (the status card shows them) unless 숨김 줄 표시 is on.
        if (this.hello?.cs !== 'track' || useStore.getState().settings.showBeacons)
          this.ev.log('sys', `CS ${this.lastCs.peer}: ifft ${m.ifft ?? '—'} m (raw ${m.raw ?? '—'}${this.lastCs.ifftMin !== null ? `, min ${this.lastCs.ifftMin}` : ''}) · ps ${m.ps ?? '—'} · rtt ${m.rtt ?? '—'}`, this.hello?.cs === 'track');
        this.setVehicle({});
        break;
      case 'trk': {
        // track build, every 5 s per anchor: {"a":"P16","up":1,"mhz":1800,"ch":70,"lat","latmax","ok","bad","why":[6],"setups","rssi","pw"} — mhz is milli-hertz
        const a = String(m.a ?? '?');
        const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
        this.trk = { ...this.trk, [a]: { a, up: !!m.up, hz: n(m.mhz) !== null ? (m.mhz as number) / 1000 : null, ch: n(m.ch), lat: n(m.lat), latmax: n(m.latmax), ok: n(m.ok) ?? 0, bad: n(m.bad) ?? 0, why: Array.isArray(m.why) ? m.why.map((x: unknown) => Number(x) || 0) : [], setups: n(m.setups), rssi: n(m.rssi), pw: n(m.pw), at: Date.now() } };
        if (useStore.getState().settings.showBeacons) this.ev.log('json', raw, true); // 4 lines every 5 s: status card only, unless 숨김 줄 표시
        this.setVehicle({});
        break;
      }
      case 'trk_turn': {
        // track build, on change: {"st":"wait|acq|hold|rest|near","by":"<id|->","up":n,"free":n} — anchor sharing with the other tag
        const by = m.by && m.by !== '-' ? String(m.by) : null;
        this.trkTurn = { st: String(m.st ?? '?'), by, up: Number(m.up) || 0, free: Number(m.free) || 0, at: Date.now() };
        this.ev.log('sys', `트랙 상태 → ${this.trkTurn.st}${by ? ` (${by})` : ''} · 링크 ${this.trkTurn.up} · 여유 ${this.trkTurn.free}`);
        this.setVehicle({});
        break;
      }
      case 'mesh': {
        // BLE mesh group chat (combo node) — rendered in the chat tab, marked as mesh
        const ageS: number = m.age ?? 0;
        // Our MMSG's fate (BLE_6_lora_combo-seeeed #5): {"dir":"ack","id":N,"from":"0x0011"} per
        // receiving node, {"dir":"fail","id":N} once the 4 sends gave up. Live only, never replayed.
        if (m.dir === 'ack' || m.dir === 'rcpt' || m.ack === true) {
          useStore.getState().markSent(this.deviceId, 'mesh');
          this.ev.log('sys', `메시 영수증${m.from ? ` ← ${m.from}` : ''}${m.id !== undefined ? ` (#${m.id})` : ''}`, true);
          break;
        }
        if (m.dir === 'fail') {
          useStore.getState().markFailedPending(this.deviceId, 'mesh');
          this.ev.log('err', `메시 도달 실패${m.id !== undefined ? ` (#${m.id})` : ''} — 재전송 4회 후 영수증 없음`);
          break;
        }
        if (m.dir === 'tx') { if (ageS > 0) this.ev.log('sys', `(기록) 메시 송신: ${m.text}`, true); break; }
        this.ev.message(`[BLE메시] ${m.text}`, { src: String(m.from ?? 'mesh'), rssi: null, snr: null, ttl: 0, hops: 0, partial: false, ageS });
        break;
      }
      case 'err':
        this.ev.log('err', `페이저: ${m.s}`);
        useStore.getState().noteCmdErr(this.deviceId, String(m.s ?? '?'));
        // An err right after our PING write is the node refusing it: an old firmware (no v1.5
        // PING verb → "unknown command"), a cadence under its grid floor, a test already running.
        // Close the test instead of showing 진행 중 0/0 until the stall timer gives up.
        if (this.rng?.running && Date.now() - this.lastPingAt < 5000) {
          const s = String(m.s ?? '?');
          const transient = /busy|running|already|in progress/i.test(s);
          if (monitorWanted.has(this.deviceId) && transient) this.monRetryLater();
          else { monitorWanted.delete(this.deviceId); this.clearMonRetry(); }
          if (!transient) { this.rng = { ...this.rng, running: false, refused: s }; this.setVehicle({}); }
        }
        break;
      case 'cfg':
        this.lastCfg = { ...m, at: Date.now() };
        if (m.node_id) this.ev.log('sys', `노드 ID → ${m.node_id} (${m.applied === 'reboot' ? '재부팅 후 적용' : '즉시 적용'})`);
        if (m.cs_cal_cm !== undefined) this.ev.log('sys', `CS 보정 저장: ${m.cs_cal_cm} cm (${m.samples}회, 피어 ${m.peer})`);
        if (m.duty !== undefined) this.ev.log('sys', `팬 듀티 → ${m.duty}%`);
        if (m.csmode !== undefined) { this.ev.log('sys', `CS 역할 → ${m.csmode} (즉시 적용, 재부팅 후 유지)`); if (this.hello) this.hello = { ...this.hello, csmode: m.csmode }; }
        // seeeed PR #29 TRACK on|off: {"t":"cfg","track":true,"applied":"now"} — NVS-saved, default on
        if (m.track !== undefined && m.near === undefined && m.node_id === undefined) {
          this.ev.log('sys', `고속 측위(track) ${m.track ? '켬 — 방 앵커 링크를 다시 잡습니다' : '끔 — 앵커 링크를 놓습니다 (수 초 걸릴 수 있음)'} (재부팅 후 유지)`);
          if (this.hello) this.hello = { ...this.hello, track: !!m.track };
        }
        // seeeed PR #22 NEAR: {"t":"cfg","near":true,"near_id":"P16","applied":"now"} — near_id null when no target is saved
        if (m.near !== undefined) {
          const nearId = m.near_id === undefined ? this.hello?.near_id ?? null : m.near_id ?? null;
          this.ev.log('sys', `근접 LED ${m.near ? '켬' : '끔'}${nearId ? ` · 대상 ${nearId}` : ' · 대상 없음'} (재부팅 후 유지)`);
          if (this.hello) this.hello = { ...this.hello, near: !!m.near, near_id: nearId };
        }
        if (m.relay !== undefined) { this.ev.log('sys', `LoRa 릴레이 ${m.relay ? '켬' : '끔'} (즉시 적용)`); if (this.hello) this.hello = { ...this.hello, relay: m.relay }; }
        if (m.ttl !== undefined) { this.ev.log('sys', `ttl 상한 → ${m.ttl} (즉시 적용)`); if (this.hello) this.hello = { ...this.hello, ttl: m.ttl }; }
        if (m.slot !== undefined || m.fwd_n !== undefined) { this.ev.log('sys', `포워드 그리드: 슬롯 ${m.slot ?? '-'} / 포워더 ${m.fwd_n ?? '?'}대`); if (this.hello) this.hello = { ...this.hello, slot: m.slot ?? null, fwd_n: m.fwd_n ?? this.hello.fwd_n }; }
        if (m.pwr !== undefined && m.node_id === undefined) { this.ev.log('sys', `TX 출력 → ${m.pwr} dBm`); if (this.hello) this.hello = { ...this.hello, dbm: m.pwr }; }
        if (this.hello) this.setVehicle({ hello: this.hello });
        this.setVehicle({});
        break;
      default:
        this.ev.log('json', raw, true);
    }
  }

  private commitNodes() {
    const list = this.pendingNodes?.list ?? [];
    this.pendingNodes = null;
    for (const n of list) {
      this.ev.nodeTouch(n.id, {
        name: n.name || undefined, lastType: n.last, infoType: n.it || undefined, info: n.info ?? '',
        rssi: n.rssi ?? null, snr: n.snr ?? null, peerRssi: n.prssi ?? null, hops: n.hops ?? -1,
        framesAbs: n.frames, ageS: n.age ?? 0,
      });
    }
  }
}
