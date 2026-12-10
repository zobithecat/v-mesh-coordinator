export type DeviceKind = 'tdeck' | 'vehicle' | 'unknown';

export interface GeoFix { lat: number; lon: number; at: number }

/** One coverage sample: the phone was here when a frame from the node arrived. */
export interface FootSample {
  at: number; // first frame heard at this spot (epoch ms)
  lat: number;
  lon: number;
  hops: number; // 0 direct, 1/2 relayed, -1 unknown — the best (lowest) seen at this spot
  type: string; // frame type of the first hit
  via: string; // gateway deviceId
  lastAt?: number; // last frame heard while still at this spot
  n?: number; // frames heard at this spot
}

export interface KnownDevice {
  id: string; // BLE peripheral id (iOS UUID / Android MAC)
  name: string;
  kind: DeviceKind;
  autoConnect: boolean;
  addedAt: number;
  lastConnectedAt: number | null;
  /** Where the phone was the last time this node was within BLE range — i.e. where the node is. */
  lastPos?: GeoFix | null;
  /** The node's own routing id when the link tells us (vehicle pager `hello`); null for the T-Deck. */
  selfNodeId?: string | null;
}

export type LinkState = 'idle' | 'connecting' | 'connected' | 'reconnecting';

export interface TDeckStatus {
  raw: string;
  rssi: number | null;
  snr: number | null;
  home: string | null;
  txq: number | null;
  ok: number | null;
  bad: number | null;
  noise: number | null;
  mtu: number | null;
  at: number;
}

/** Channel Sounding role (BLE_6_lora_combo PR #12 `CS <mode>`). */
export type CsMode = 'off' | 'anchor' | 'dual' | 'tag';

/** Vehicle pager `st` JSON, verbatim fields. */
export interface VehicleStatus {
  parked: boolean;
  sensor: string;
  temp: number | null;
  hum: number | null;
  hpa: number | null;
  hot: boolean;
  vbat: number | null;
  bpct: number | null;
  blow: boolean;
  up: number;
  awake: number | null;
  nodes: number;
  link: boolean;
  radio: number;
  rssi: number | null;
  rx: number;
  dup: number;
  bad: number;
  tx: number;
  lbt: number;
  bcn_n: number;
  bcn_in: number | null;
  at: number; // phone epoch ms when received
  // combo node extras (all optional; vehicle pager never sends them)
  gas?: string;
  gst?: string; // '-' none · 'W' warming · 'R' ready (+ 'G' alarm)
  gmv?: number | null;
  gwarm?: number;
  gratio?: number | null;
  gco?: number | null;
  galarm?: boolean;
  cs?: string;
  cslink?: boolean;
  cspeer?: string | null;
  csd?: number | null;
  mesh?: boolean;
  phone_mtu?: number;
  // fan node (lora-fan-control)
  duty?: number; // %
  rpm?: number;
  txon?: boolean; // LoRa transmit switch
  rst?: string; // last reset reason
  crc?: number; // PHY CRC the module confirmed: 1, 0, -1 = not confirmed
  pos?: { lat: number; lon: number; acc: number | null; age: number } | null; // what the node holds for !POS
  time?: { epoch: number; src: string; age: number } | null; // node clock (BLE v1.3)
  cscal?: number;
  evac?: string | null;
  tag?: boolean;
  csmode?: CsMode; // BLE_6_lora_combo PR #12: off | anchor | dual | tag (absent = old firmware, TAG on/off only)
  near_m?: number | null; // seeeed PR #22 NEAR: distance the proximity LED is blinking for (m), null = off or searching
  relay?: boolean;
  fwd?: number; // frames forwarded since boot
  ttl?: number;
  // BLE v1.5 / v1.6
  profile?: 'normal' | 'sos';
  profile_left_s?: number | null;
  sos?: string | null; // alarm letter this node is calling with
  pwr?: number;
  pend?: number; // addressed messages awaiting a receipt
}

/** One row of a BLE v1.5 `PING` link check (`t:"rng"`). */
export interface RngRow {
  seq: number; dst: string; ok: boolean; late: boolean;
  rssi: number | null; snr: number | null; // the PONG at us
  prssi: number | null; psnr: number | null; // the PING at them (PONG's optional pair)
  hops: number; ttl: number | null; rttMs: number | null; at: number;
  batch?: number; // link monitor: which PING batch this row came from (seq restarts per batch)
}
/** Link monitor (끌 때까지 N초마다 PING): the app chains `PING <dst> <batch> <cadence>` tests until stopped. */
export interface RngMonitor { cadenceS: number; batch: number; miss: number; lostAt: number | null; lastOkAt: number | null }
export interface RngTest {
  dst: string; rows: RngRow[]; n: number; okn: number; total: number; startedAt: number; running: boolean; monitor?: RngMonitor | null;
  /** The node answered the PING write with `err` (no v1.5 PING verb, bad cadence…): the test never started. */
  refused?: string | null;
}
export interface ProfileEvent { profile: 'normal' | 'sos'; inS: number; holdMin: number | null; by: string; at: number }

/** A `!SOS` distress call as seen from this phone, one per (from, alarm). */
export interface SosCall {
  from: string; alarm: string; lat: number | null; lon: number | null; batt: number | null; text: string;
  rssi: number | null; snr: number | null; hops: number; firstAt: number; lastAt: number; copies: number; via: string; cleared: boolean;
}

export interface VehicleHello {
  id: string;
  name: string;
  fw: string;
  proto: string;
  freq: number;
  sf: number;
  dbm: number;
  bcn_s: number;
  warn_c: number | null;
  sleep_s: number;
  /** Node class for dashboard selection (BLE_LINK Profile B, new key). Absent = 'vehicle'. */
  kind?: 'vehicle' | 'air' | string;
  // XIAO nRF54L15 combo node (BLE_6_lora_combo-seeeed)
  board?: string;
  gas?: string; // sensor model or 'none'
  co_warn?: number; // ppm threshold
  cs?: 'dual' | 'initiator' | 'reflector' | 'none' | string;
  mesh?: number; // BLE mesh unicast address
  pos?: boolean; // accepts the POS verb (BLE v1.2)
  time?: boolean; // accepts the TIME verb (BLE v1.3)
  cs_cal_cm?: number; // stored CS distance calibration offset (BLE v1.3)
  evac?: boolean;
  csmode?: CsMode; // PR #12: CS role, persisted; replaces TAG on/off when present
  // seeeed PR #22 (xiao54-1.4, proto 1.29): proximity LED. `near` key absent = no NEAR verb in this build.
  near?: boolean; // LED on
  near_id?: string | null; // saved target node; null = none yet (NEAR on → err)
  // seeeed PR #29 (xiao54-1.6): track build positioning switch. true/false = track build on/off,
  // null = a build without the track role, key absent = older firmware. Both → no toggle.
  track?: boolean | null;
  ocp?: number; // PA current-limit register (0x38 = 56 is normal)
  ocp_fix?: number; // times the firmware had to raise it back
  relay?: boolean; // §6 relay role on (BLE v1.4); absent = firmware without RELAY/TTL
  ttl?: number; // ttl cap for frames this node originates, 1–3
  // BLE v1.5 / v1.6
  slot?: number | null; // §6 forward-grid slot (null = not a forwarder)
  fwd_n?: number; // forwarders in the deployment (R)
  pwr_max?: number; // dBm the module can do
  sos?: boolean; // implements the SOS profile + CAD rendezvous
  amsg?: boolean; // implements !MSG / !ACK
}

/** Track build (seeeed PR #23, hello.cs "track"): per-anchor link statistics, `t:"trk"` every 5 s. */
export interface TrackLink { a: string; up: boolean; hz: number | null; ch: number | null; lat: number | null; latmax: number | null; ok: number; bad: number; why: number[]; setups: number | null; rssi: number | null; pw: number | null; at: number }
/** `why` indices (cs_track.c, same order as the serial-log abbreviations): cumulative dropped-procedure counts by reason. */
export const TRK_WHY = ['데이터 오류', '카운터 불일치', '로컬 스텝 없음', '중단', '추정 실패', '데이터 지연 포기'] as const;
/** The two that matter in the field: 3 abort (anchor advertising/schedule clash), 5 gave-up (weak link or anchor TX buffer). */
export const TRK_WHY_HOT = [3, 5];
/** Track build: sharing the anchors with the other tag — `t:"trk_turn"` on every state change. */
export interface TrackTurn { st: 'wait' | 'acq' | 'hold' | 'rest' | 'near' | string; by: string | null; up: number; free: number; at: number }
/** One finished Channel Sounding visit (`t:"cs"`). */
export interface CsVisit { peer: string; ifft: number | null; ps: number | null; rtt: number | null; raw: number | null; ifftMin: number | null; at: number } // ifftMin: P11 8108069+, undefined → old firmware

export interface LinkInfo {
  deviceId: string;
  kind: DeviceKind;
  state: LinkState;
  name: string;
  lastError: string | null;
  tdeck?: TDeckStatus;
  vehicle?: {
    hello: VehicleHello | null; status: VehicleStatus | null; lastBeacon: string | null; beaconCount: number;
    lastCs?: CsVisit | null; csVisits?: CsVisit[]; lastCfg?: Record<string, unknown> | null;
    trk?: Record<string, TrackLink>; trkTurn?: TrackTurn | null; // track build only
    /** The node's last `err` reply (a verb it does not know, a full queue…), for the UI to react to. */
    lastCmdErr?: { s: string; at: number } | null;
    rng?: RngTest | null; // BLE v1.5 link check in progress / last result
    lastProfile?: ProfileEvent | null;
  };
  noteCount?: number;
}

export interface MeshNode {
  id: string; // 3-char routing id
  name: string; // display id from HB ('' if unknown)
  lastType: string;
  infoType: string; // RB/RS/CAR/FS/CS or ''
  info: string; // raw args of the last status L1
  rssi: number | null; // last DIRECT frame RSSI (vehicle path only — gateway path has none)
  snr: number | null;
  peerRssi: number | null;
  hops: number; // -1 unknown
  firstSeen: number; // epoch ms
  lastSeen: number; // epoch ms
  frames: number;
  via: string; // deviceId of the link that heard it last
  online: boolean;
  lostNotifiedAt: number | null;
  lat: number | null;
  lon: number | null;
  locSource: 'phone' | 'beacon' | 'pos' | null;
  locAt: number | null;
}

export interface ChatMessage {
  id: string;
  dir: 'rx' | 'tx';
  from: string; // routing id or 'me'
  fromName: string | null;
  text: string;
  rssi: number | null;
  snr: number | null;
  hops: number;
  at: number;
  partial: boolean;
  pending: boolean;
  via: string;
  /** Mesh chat: the node retransmits until a receipt arrives (≈ 1 min). 'amsg' = addressed !MSG (BLE v1.6). */
  kind?: 'lora' | 'mesh' | 'amsg';
  failed?: boolean; // no receipt within the retry window
  dst?: string; // amsg: the one node it was for
  mid?: string; // amsg: the node's message id (assigned on the tx echo)
  tries?: number; // amsg: sends so far
}

export interface AlertItem {
  id: string; // alertId or synthetic
  from: string;
  mtype: 'A' | 'U' | 'C' | 'T';
  sev: number;
  area: string;
  expMin: number | null;
  ref: string;
  text: string;
  at: number;
  via: string;
  cleared: boolean;
}

export interface ConsoleLine {
  id: number;
  at: number;
  via: string;
  cls: 'L0' | 'L1' | 'L2' | 'bare' | 'sys' | 'err' | 'me' | 'json' | 'corrupt' | 'dup';
  text: string;
  hidden: boolean; // beacon-class, hidden unless "show beacons"
}

// ---- Field-test run mode ----
export type RunRole = 'tx' | 'relay' | 'gw' | 'observer';

export interface Run {
  id: string; // [A-Za-z0-9]{1,8}, goes on the air in every !TX
  startedAt: number;
  endedAt?: number;
  role: RunRole;
  via: string; // deviceId of the link this phone used
  plan: { count: number; intervalMs: number; sizeB: number; pwrDbm: number | null };
  ntpOffsetMs: number | null; // server − phone clock, measured once at start (null = no network)
  note: string; // site · weather · antenna height … free text
}

/** One received !TX probe. */
export interface RxSample {
  run: string; seq: number; txTs: number; rxAt: number;
  rssi: number | null; snr: number | null; hops: number;
  txLat: number | null; txLon: number | null;
  rxLat: number | null; rxLon: number | null; distM: number | null;
  via: string;
  partial?: boolean; // the probe arrived truncated (a chunk was lost)
}

/** One probe this phone's node sent (the sender's own log, so CSVs merge on (run, seq)). */
export interface TxSample { run: string; seq: number; at: number; lat: number | null; lon: number | null; pwr: number | null; via: string; mode: 'l1' | 'chat' }

export interface RunMarker { run: string; at: number; kind: 'relay_off' | 'relay_on' | 'recovered' | 'note'; text?: string }

/** Live state of the sender while a tx run is going (not persisted). */
export interface TxState { runId: string; seq: number; sent: number; errors: number; lastErr: string | null; nextAt: number | null; lineBytes: number }

/** Geiger-style proximity beep: silent at/below farDbm, fastest at/above nearDbm, linear between. */
export interface GwBeep { enabled: boolean; nodeId: string | null; farDbm: number; nearDbm: number }

export interface Settings {
  notifyNewNode: boolean;
  notifyNodeLost: boolean;
  notifyAlert: boolean;
  notifyChat: boolean;
  notifyLink: boolean;
  lostAfterMin: number;
  showBeacons: boolean;
  rawConsole: boolean;
  pinNewNodes: boolean;
  keepAwakeInForeground: boolean;
  /** Hand the phone's fix to connected nodes that take POS (so they beacon !POS). Off by default: it puts you on an open channel. */
  sharePosition: boolean;
  /** Field test: hide the chat tab, no !AL banner, no dead-man alarms. */
  fieldMode: boolean;
  /** One beep + vibration when a chosen node's direct RSSI climbs past rssiOn (re-armed below rssiOff). */
  gwBeep: GwBeep;
  /** Edge router (edged on the Pi, tailnet only): room positioning + anchor calibration API. */
  edgedUrl: string;
}

export const DEFAULT_SETTINGS: Settings = {
  notifyNewNode: true,
  notifyNodeLost: true,
  notifyAlert: true,
  notifyChat: true,
  notifyLink: true,
  lostAfterMin: 5,
  showBeacons: false,
  rawConsole: false,
  pinNewNodes: true,
  keepAwakeInForeground: false,
  sharePosition: false,
  fieldMode: false,
  gwBeep: { enabled: false, nodeId: null, farDbm: -100, nearDbm: -55 },
  edgedUrl: 'https://02-pizeroatoffice-2.tail1112bc.ts.net',
};
