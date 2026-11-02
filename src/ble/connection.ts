import { PermissionsAndroid, Platform } from 'react-native';
import { Device, State, Subscription } from 'react-native-ble-plx';
import { bleManager, onRestoredState } from './manager';
import { NUS_SVC, SCAN_SERVICES, TDECK_SVC, uuidEq } from './uuids';
import { MeshLink } from './link';
import { TDeckLink } from './tdeckLink';
import { VehicleLink } from './vehicleLink';
import { makeLinkEvents, trackGatewayPosition } from '../services/coordinator';
import { notify, setForegroundService } from '../services/notifications';
import { deadman } from '../services/deadman';
import { useStore } from '../store/useStore';
import { DeviceKind } from '../store/types';

export function kindFromName(name: string | null | undefined): DeviceKind {
  if (!name) return 'unknown';
  if (name.startsWith('T-Deck')) return 'tdeck';
  if (name.startsWith('PAGER')) return 'vehicle';
  return 'unknown';
}
export function kindFromServices(uuids: string[] | null | undefined): DeviceKind {
  if (!uuids) return 'unknown';
  if (uuids.some((u) => uuidEq(u, TDECK_SVC))) return 'tdeck';
  if (uuids.some((u) => uuidEq(u, NUS_SVC))) return 'vehicle';
  return 'unknown';
}

/** Android 12+: BLUETOOTH_SCAN / CONNECT are runtime permissions; older: fine location for scan. */
export async function ensureBlePermissions(): Promise<boolean> {
  if (Platform.OS !== 'android') return true;
  try {
    const api = Platform.Version as number;
    const wanted = api >= 31
      ? [PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN, PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT, PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION]
      : [PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION];
    const res = await PermissionsAndroid.requestMultiple(wanted);
    return wanted.every((p) => res[p] === PermissionsAndroid.RESULTS.GRANTED);
  } catch { return false; }
}

interface Slot {
  link: MeshLink | null;
  wanted: boolean; // user wants this device connected (auto-connect)
  disconnectSub: Subscription | null;
  retryTimer: ReturnType<typeof setTimeout> | null;
  connecting: boolean;
  attaching: boolean; // attach() past its guard but before s.link is set (discovery awaits)
}

class ConnectionManager {
  private slots = new Map<string, Slot>();
  private started = false;
  private stateSub: Subscription | null = null;
  private scanning = false;

  private S() { return useStore.getState(); }
  private slot(id: string): Slot {
    let s = this.slots.get(id);
    if (!s) { s = { link: null, wanted: false, disconnectSub: null, retryTimer: null, connecting: false, attaching: false }; this.slots.set(id, s); }
    return s;
  }
  private linkName(id: string) { return this.S().devices[id]?.name || this.S().links[id]?.name || id; }

  /** Call once at app start: resume every auto-connect device as soon as the radio is on. */
  start(): void {
    if (this.started) return;
    this.started = true;
    onRestoredState((st) => {
      // iOS relaunched us for a restored connection: re-attach to whatever is already connected
      st.connectedPeripherals.forEach((d) => {
        this.attach(d.id, d.name).catch((e) => {
          this.S().setLink(d.id, { state: 'reconnecting', lastError: e?.message ?? String(e) });
          this.scheduleRetry(d.id, 2000);
        });
      });
    });
    this.stateSub = bleManager.onStateChange(async (s) => {
      if (s === State.PoweredOn) {
        await ensureBlePermissions();
        Object.values(this.S().devices).filter((d) => d.autoConnect).forEach((d) => this.want(d.id));
      } else if (s === State.PoweredOff || s === State.Unauthorized) {
        for (const [id] of this.slots) this.S().setLink(id, { state: 'idle', lastError: `블루투스 ${s}` });
      }
    }, true);
  }

  /** Mark a device as wanted and (re)connect until told otherwise. */
  want(id: string): void {
    const s = this.slot(id);
    s.wanted = true;
    if (this.S().devices[id] && !this.S().devices[id].autoConnect) this.S().setDeviceAuto(id, true);
    void this.updateForeground();
    void this.ensureConnected(id);
  }

  async forget(id: string, remove: boolean): Promise<void> {
    const s = this.slot(id);
    s.wanted = false;
    if (s.retryTimer) { clearTimeout(s.retryTimer); s.retryTimer = null; }
    s.link?.close(); s.link = null;
    s.disconnectSub?.remove(); s.disconnectSub = null;
    void deadman.linkDown(id);
    try { await bleManager.cancelDeviceConnection(id); } catch { /* not connected */ }
    if (remove) { this.S().removeDevice(id); this.slots.delete(id); }
    else { this.S().setLink(id, { state: 'idle' }); this.S().setDeviceAuto(id, false); }
    void this.updateForeground();
  }

  private async updateForeground() {
    const wanted = [...this.slots.values()].filter((s) => s.wanted).length;
    const connected = [...this.slots.values()].filter((s) => s.link).length;
    await setForegroundService(wanted > 0, `${connected}/${wanted} 장치 연결됨 · LoRa 메시 수신 중`);
  }

  private scheduleRetry(id: string, ms: number) {
    const s = this.slot(id);
    if (!s.wanted || s.retryTimer) return;
    s.retryTimer = setTimeout(() => { s.retryTimer = null; void this.ensureConnected(id); }, ms);
  }

  private async ensureConnected(id: string): Promise<void> {
    const s = this.slot(id);
    if (!s.wanted || s.connecting || s.attaching || s.link) return;
    s.connecting = true;
    const name = this.linkName(id);
    const hadLink = (this.S().links[id]?.state ?? 'idle') !== 'idle';
    this.S().setLink(id, { state: hadLink ? 'reconnecting' : 'connecting', name, lastError: null, kind: this.S().devices[id]?.kind ?? 'unknown' });
    try {
      let dev: Device;
      if (await bleManager.isDeviceConnected(id)) {
        dev = (await bleManager.devices([id]))[0];
      } else {
        // No timeout: on iOS a pending connect survives backgrounding and completes whenever the
        // peripheral comes into range; on Android autoConnect does the same via the stack.
        dev = await bleManager.connectToDevice(id, {
          autoConnect: Platform.OS === 'android',
          requestMTU: Platform.OS === 'android' ? 247 : undefined,
        });
      }
      await this.attach(dev.id, dev.name ?? name);
    } catch (e: any) {
      if (!s.wanted) return;
      this.S().setLink(id, { state: 'reconnecting', lastError: e?.message ?? String(e) });
      this.scheduleRetry(id, 3000);
    } finally {
      s.connecting = false;
    }
  }

  /** Discover, pick the link type, subscribe. Used for fresh connects and iOS state restoration. */
  private async attach(id: string, name: string | null): Promise<void> {
    const s = this.slot(id);
    // iOS state restoration and PoweredOn → want() both arrive at app start for the same device;
    // the second must not pass while the first is still in discovery, or the device ends up with
    // two subscribed links and every line is handled (and logged) twice (seen 2026-11-02).
    if (s.link || s.attaching) return;
    s.attaching = true;
    try { await this.attachInner(s, id, name); } finally { s.attaching = false; }
  }
  private async attachInner(s: Slot, id: string, name: string | null): Promise<void> {
    s.wanted = true;
    const dev = await bleManager.discoverAllServicesAndCharacteristicsForDevice(id);
    const services = await dev.services();
    if (s.link) return; // someone else finished first while we were discovering
    let kind = kindFromServices(services.map((x) => x.uuid));
    if (kind === 'unknown') kind = kindFromName(name);
    if (kind === 'unknown') throw new Error('T-Deck 게이트웨이도 차량 페이저도 아닌 장치입니다');
    let linkRef: MeshLink | null = null;
    const ev = makeLinkEvents(id, () => this.linkName(id), () => linkRef?.selfNodeId ?? null);
    const link: MeshLink = kind === 'tdeck' ? new TDeckLink(id, ev) : new VehicleLink(id, ev);
    linkRef = link;
    s.disconnectSub?.remove();
    s.disconnectSub = bleManager.onDeviceDisconnected(id, (err) => {
      s.disconnectSub?.remove(); s.disconnectSub = null;
      s.link?.close(); s.link = null;
      const st = this.S();
      st.log({ via: id, cls: 'sys', text: `연결 끊김${err ? ': ' + err.message : ''}`, hidden: false });
      st.setLink(id, { state: s.wanted ? 'reconnecting' : 'idle', lastError: err?.message ?? null });
      // we are awake for this event: post the real notification and drop the OS alarm for it
      void deadman.linkDown(id).then(() => notify.link(this.linkName(id), false));
      if (this.connectedLinks().length === 0) void deadman.nodesSilence();
      void this.updateForeground();
      if (s.wanted) this.scheduleRetry(id, 1500);
    });
    s.link = link;
    const st = this.S();
    // A stored name wins over what BLE reports now: iOS hands back the cached GAP name
    // ("ME25LS02 CS Initiator") or nothing, and that used to overwrite "PAGER-P10" on every
    // reconnect. Only a missing / UUID-looking stored name is replaced.
    const stored = st.devices[id]?.name;
    const storedUseful = !!stored && stored !== id && !/^[0-9A-F-]{20,}$/i.test(stored);
    const label = storedUseful ? stored! : (name && name !== id ? name : stored || id);
    st.addDevice({
      id, name: label, kind, autoConnect: st.devices[id]?.autoConnect ?? true,
      addedAt: st.devices[id]?.addedAt ?? Date.now(), lastConnectedAt: Date.now(),
    });
    st.setLink(id, { state: 'connected', kind, name: label, lastError: null });
    st.log({ via: id, cls: 'sys', text: `연결됨: ${label} (${kind === 'tdeck' ? 'T-Deck 게이트웨이' : '차량 페이저'})`, hidden: false });
    try {
      await link.open();
    } catch (e: any) {
      st.log({ via: id, cls: 'err', text: `구독 실패: ${e?.message ?? e}`, hidden: false });
    }
    notify.link(label, true);
    void deadman.linkAlive(id, label);
    void deadman.nodesChanged();
    void trackGatewayPosition(id, link.selfNodeId, true);
    void this.updateForeground();
  }

  /** Scan for both device kinds. Returns a stop function. */
  scan(onFound: (d: { id: string; name: string; kind: DeviceKind; rssi: number | null }) => void, onError?: (e: string) => void): () => void {
    if (this.scanning) bleManager.stopDeviceScan();
    this.scanning = true;
    void ensureBlePermissions().then((ok) => {
      if (!ok) { onError?.('블루투스/위치 권한이 필요합니다'); this.scanning = false; return; }
      if (!this.scanning) return;
      bleManager.startDeviceScan(SCAN_SERVICES, { allowDuplicates: false }, (err, dev) => {
      if (err) { onError?.(err.message); this.scanning = false; return; }
      if (!dev) return;
      // iOS reports the cached GAP device name (e.g. "ME25LS02 CS Initiator") as `name` once it
      // has ever seen the peripheral; the advertised local name ("PAGER-P10") is what the node
      // means us to see, so prefer it.
      const name = dev.localName ?? dev.name ?? '';
      let kind = kindFromServices(dev.serviceUUIDs);
      if (kind === 'unknown') kind = kindFromName(name);
        onFound({ id: dev.id, name: name || dev.id, kind, rssi: dev.rssi ?? null });
      });
    });
    return () => { if (this.scanning) { bleManager.stopDeviceScan(); this.scanning = false; } };
  }

  /** User picked a scanned device: remember it with auto-connect on and connect now. */
  connectNew(d: { id: string; name: string; kind: DeviceKind }): void {
    const st = this.S();
    st.addDevice({ id: d.id, name: d.name, kind: d.kind, autoConnect: true, addedAt: Date.now(), lastConnectedAt: null });
    this.want(d.id);
  }

  link(id: string): MeshLink | null { return this.slots.get(id)?.link ?? null; }
  connectedLinks(): MeshLink[] { return [...this.slots.values()].map((s) => s.link).filter((l): l is MeshLink => !!l); }

  async sendChat(deviceId: string, text: string): Promise<void> {
    const link = this.link(deviceId);
    if (!link) throw new Error('연결된 장치가 없습니다');
    const st = this.S();
    st.addMessage({
      id: `tx-${Date.now()}`, dir: 'tx', from: 'me', fromName: null, text, rssi: null, snr: null, hops: 0,
      at: Date.now(), partial: false, pending: true, via: deviceId, kind: 'lora',
    });
    try {
      await link.sendChat(text);
      st.log({ via: deviceId, cls: 'me', text, hidden: false });
    } catch (e: any) {
      st.markSent(deviceId);
      st.log({ via: deviceId, cls: 'err', text: `전송 실패: ${e?.message ?? e}`, hidden: false });
      throw e;
    }
  }

  /** BLE v1.6: one addressed !MSG with a receipt. The node picks the mid; the tx echo binds it to this bubble. */
  async sendAddressed(deviceId: string, dst: string, text: string): Promise<void> {
    const link = this.link(deviceId);
    if (!link) throw new Error('연결된 장치가 없습니다');
    const d = dst.trim().toUpperCase();
    if (!/^[A-Z][0-9A-F]{2}$/.test(d)) throw new Error('수신자는 라우팅 id (예: P53)');
    if (d === link.selfNodeId) throw new Error('자기 자신에게는 보낼 수 없습니다');
    const t = text.trim().replace(/\n/g, ' ');
    if (!t) return;
    const st = this.S();
    st.addMessage({
      id: `tx-${Date.now()}`, dir: 'tx', from: 'me', fromName: null, text: t, rssi: null, snr: null, hops: 0,
      at: Date.now(), partial: false, pending: true, via: deviceId, kind: 'amsg', dst: d,
    });
    await link.command(`MSG @${d} ${t}`);
    st.log({ via: deviceId, cls: 'me', text: `(→ ${d}) ${t}`, hidden: false });
  }

  /** Combo node only: send over BLE mesh instead of LoRa (MMSG). */
  async sendMeshChat(deviceId: string, text: string): Promise<void> {
    const link = this.link(deviceId);
    if (!link) throw new Error('연결된 장치가 없습니다');
    const st = this.S();
    const id = `tx-${Date.now()}`;
    st.addMessage({
      id, dir: 'tx', from: 'me', fromName: null, text: `[BLE메시] ${text}`, rssi: null, snr: null, hops: 0,
      at: Date.now(), partial: false, pending: true, via: deviceId, kind: 'mesh',
    });
    await link.command('MMSG ' + text.replace(/\n/g, ' '));
    st.log({ via: deviceId, cls: 'me', text: `(BLE 메시) ${text}`, hidden: false });
    // The node resends until a receipt arrives, up to ~1 min (fw 2026-10-07). No receipt → say so.
    setTimeout(() => useStore.getState().markFailed(id), 70_000);
  }

  tick(): void { for (const l of this.connectedLinks()) l.tick(); }
}

export const connections = new ConnectionManager();
