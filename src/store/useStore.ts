import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  AlertItem, ChatMessage, ConsoleLine, DEFAULT_SETTINGS, FootSample, KnownDevice, LinkInfo, MeshNode, Settings,
} from './types';

const MAX_MESSAGES = 500;
const MAX_ALERTS = 100;
const MAX_CONSOLE = 600;

export interface NodeUpsert {
  id: string;
  via: string;
  at?: number;
  name?: string;
  lastType?: string;
  infoType?: string;
  info?: string;
  rssi?: number | null;
  snr?: number | null;
  peerRssi?: number | null;
  hops?: number;
  framesDelta?: number;
  framesAbs?: number;
  firstSeenHint?: number; // vehicle path: now - age*1000
}

interface State {
  settings: Settings;
  devices: Record<string, KnownDevice>;
  links: Record<string, LinkInfo>;
  nodes: Record<string, MeshNode>;
  footprints: Record<string, FootSample[]>;
  messages: ChatMessage[];
  alerts: AlertItem[];
  console: ConsoleLine[];
  unreadChat: number;
  activeTab: string;
  consoleSeq: number;
  collapsed: Record<string, boolean>;
  setCollapsed: (key: string, v: boolean) => void;

  setSettings: (p: Partial<Settings>) => void;
  addDevice: (d: KnownDevice) => void;
  removeDevice: (id: string) => void;
  setDeviceAuto: (id: string, on: boolean) => void;
  touchDeviceConnected: (id: string) => void;
  setDevicePos: (id: string, pos: { lat: number; lon: number }, selfNodeId?: string | null) => void;
  setLink: (id: string, p: Partial<LinkInfo>) => void;
  removeLink: (id: string) => void;

  /** Upserts a node; returns true when the node is new to this phone. */
  upsertNode: (u: NodeUpsert) => { isNew: boolean; cameBack: boolean; stale: boolean };
  setNodeLocation: (id: string, lat: number, lon: number, source: 'phone' | 'beacon' | 'pos') => void;
  markNodeLost: (id: string, at: number) => void;
  removeNode: (id: string) => void;
  clearNodes: () => void;
  addFootprint: (id: string, s: FootSample) => void;
  touchFootprint: (id: string, at: number, hops: number) => void;
  clearFootprints: (id?: string) => void;

  addMessage: (m: ChatMessage) => void;
  markSent: (via: string, kind?: 'lora' | 'mesh') => void;
  markFailed: (id: string) => void;
  /** The node gave up on the pending mesh message sent through `via` (dir:"fail"). */
  markFailedPending: (via: string, kind: 'lora' | 'mesh') => void;
  clearChat: () => void;
  setUnreadChat: (n: number) => void;
  setActiveTab: (t: string) => void;

  addAlert: (a: AlertItem) => void;
  clearAlert: (id: string) => void;

  log: (l: Omit<ConsoleLine, 'id' | 'at'> & { at?: number }) => void;
  clearConsole: () => void;
}

export const useStore = create<State>()(
  persist(
    (set, get) => ({
      settings: DEFAULT_SETTINGS,
      devices: {},
      links: {},
      nodes: {},
      footprints: {},
      messages: [],
      alerts: [],
      console: [],
      unreadChat: 0,
      activeTab: 'status',
      consoleSeq: 0,
      collapsed: {},
      setCollapsed: (key, v) => set((s) => ({ collapsed: { ...s.collapsed, [key]: v } })),

      setSettings: (p) => set((s) => ({ settings: { ...s.settings, ...p } })),
      addDevice: (d) => set((s) => ({ devices: { ...s.devices, [d.id]: { ...s.devices[d.id], ...d } } })),
      removeDevice: (id) =>
        set((s) => {
          const devices = { ...s.devices };
          delete devices[id];
          const links = { ...s.links };
          delete links[id];
          return { devices, links };
        }),
      setDeviceAuto: (id, on) =>
        set((s) => (s.devices[id] ? { devices: { ...s.devices, [id]: { ...s.devices[id], autoConnect: on } } } : {})),
      touchDeviceConnected: (id) =>
        set((s) =>
          s.devices[id] ? { devices: { ...s.devices, [id]: { ...s.devices[id], lastConnectedAt: Date.now() } } } : {},
        ),
      setDevicePos: (id, pos, selfNodeId) =>
        set((s) => {
          const d = s.devices[id];
          if (!d) return {};
          const fix = { lat: pos.lat, lon: pos.lon, at: Date.now() };
          const devices = { ...s.devices, [id]: { ...d, lastPos: fix, selfNodeId: selfNodeId ?? d.selfNodeId ?? null } };
          // the node that is physically next to the phone is also a mesh node: keep its pin with us
          const nid = selfNodeId ?? d.selfNodeId;
          const nodes = nid && s.nodes[nid] && s.nodes[nid].locSource !== 'beacon'
            ? { ...s.nodes, [nid]: { ...s.nodes[nid], lat: fix.lat, lon: fix.lon, locSource: 'phone' as const, locAt: fix.at } }
            : s.nodes;
          return { devices, nodes };
        }),
      setLink: (id, p) =>
        set((s) => {
          const prev = s.links[id] ?? { deviceId: id, kind: 'unknown', state: 'idle', name: '', lastError: null };
          return { links: { ...s.links, [id]: { ...prev, ...p } } };
        }),
      removeLink: (id) =>
        set((s) => {
          const links = { ...s.links };
          delete links[id];
          return { links };
        }),

      upsertNode: (u) => {
        const now = u.at ?? Date.now();
        const prev = get().nodes[u.id];
        const isNew = !prev;
        // A replayed table row (vehicle path, age > N min) is old news: file it, but neither
        // "online" nor "came back" is true for it, and no notification should fire.
        const stale = Date.now() - now > Math.max(1, get().settings.lostAfterMin) * 60_000;
        const cameBack = !!prev && !prev.online && !stale;
        const next: MeshNode = prev
          ? { ...prev }
          : {
              id: u.id, name: '', lastType: '', infoType: '', info: '', rssi: null, snr: null, peerRssi: null,
              hops: -1, firstSeen: u.firstSeenHint ?? now, lastSeen: now, frames: 0, via: u.via, online: true,
              lostNotifiedAt: null, lat: null, lon: null, locSource: null, locAt: null,
            };
        if (now < next.lastSeen && !isNew) {
          // older than what we already know: only the row's metadata can be newer, not its liveness
          set((s) => ({ nodes: { ...s.nodes, [u.id]: next } }));
          return { isNew, cameBack: false, stale: true };
        }
        next.lastSeen = now;
        next.via = u.via;
        if (stale) {
          next.online = false;
          next.lostNotifiedAt = next.lostNotifiedAt ?? now; // already "lost" when we learnt of it
        } else {
          next.online = true;
          next.lostNotifiedAt = null;
        }
        if (u.name !== undefined && u.name !== '') next.name = u.name;
        if (u.lastType !== undefined) next.lastType = u.lastType;
        if (u.infoType !== undefined && u.infoType !== '') { next.infoType = u.infoType; next.info = u.info ?? ''; }
        if (u.rssi !== undefined) { next.rssi = u.rssi; }
        if (u.snr !== undefined) { next.snr = u.snr; }
        if (u.peerRssi !== undefined) next.peerRssi = u.peerRssi;
        if (u.hops !== undefined) next.hops = u.hops;
        if (u.framesAbs !== undefined) next.frames = Math.max(next.frames, u.framesAbs);
        else next.frames += u.framesDelta ?? 1;
        set((s) => ({ nodes: { ...s.nodes, [u.id]: next } }));
        return { isNew, cameBack, stale };
      },
      setNodeLocation: (id, lat, lon, source) =>
        set((s) => {
          const n = s.nodes[id];
          if (!n) return {};
          // a position the node reported itself (!RB, !POS) always beats where the phone happened to be
          if ((n.locSource === 'beacon' || n.locSource === 'pos') && source === 'phone') return {};
          return { nodes: { ...s.nodes, [id]: { ...n, lat, lon, locSource: source, locAt: Date.now() } } };
        }),
      markNodeLost: (id, at) =>
        set((s) => (s.nodes[id] ? { nodes: { ...s.nodes, [id]: { ...s.nodes[id], online: false, lostNotifiedAt: at } } } : {})),
      removeNode: (id) =>
        set((s) => {
          const nodes = { ...s.nodes };
          delete nodes[id];
          return { nodes };
        }),
      clearNodes: () => set({ nodes: {} }),
      addFootprint: (id, s) =>
        set((st) => {
          const list = [...(st.footprints[id] ?? []), { ...s, lastAt: s.at, n: 1 }];
          // over the cap: drop every other sample from the older half, keep first and last intact
          if (list.length > 600) {
            const keepFrom = Math.floor(list.length / 2);
            const thinned = list.filter((_, i) => i === 0 || i >= keepFrom || i % 2 === 0);
            return { footprints: { ...st.footprints, [id]: thinned } };
          }
          return { footprints: { ...st.footprints, [id]: list } };
        }),
      touchFootprint: (id, at, hops) =>
        set((st) => {
          const list = st.footprints[id];
          if (!list || list.length === 0) return {};
          const last = list[list.length - 1];
          const upd: FootSample = {
            ...last, lastAt: at, n: (last.n ?? 1) + 1,
            hops: hops >= 0 && (last.hops < 0 || hops < last.hops) ? hops : last.hops,
          };
          return { footprints: { ...st.footprints, [id]: [...list.slice(0, -1), upd] } };
        }),
      clearFootprints: (id) =>
        set((st) => {
          if (!id) return { footprints: {} };
          const footprints = { ...st.footprints };
          delete footprints[id];
          return { footprints };
        }),

      addMessage: (m) =>
        set((s) => {
          const messages = [...s.messages, m];
          if (messages.length > MAX_MESSAGES) messages.splice(0, messages.length - MAX_MESSAGES);
          const unread = m.dir === 'rx' && s.activeTab !== 'chat' ? s.unreadChat + 1 : s.unreadChat;
          return { messages, unreadChat: unread };
        }),
      markSent: (via, kind) =>
        set((s) => {
          const idx = s.messages.findIndex((m) => m.pending && m.via === via && (kind ? (m.kind ?? 'lora') === kind : true));
          if (idx < 0) return {};
          const messages = s.messages.slice();
          messages[idx] = { ...messages[idx], pending: false, failed: false };
          return { messages };
        }),
      markFailedPending: (via, kind) =>
        set((s) => {
          const idx = s.messages.findIndex((m) => m.pending && m.via === via && (m.kind ?? 'lora') === kind);
          if (idx < 0) return {};
          const messages = s.messages.slice();
          messages[idx] = { ...messages[idx], pending: false, failed: true };
          return { messages };
        }),
      markFailed: (id) =>
        set((s) => {
          const idx = s.messages.findIndex((m) => m.id === id);
          if (idx < 0 || !s.messages[idx].pending) return {};
          const messages = s.messages.slice();
          messages[idx] = { ...messages[idx], pending: false, failed: true };
          return { messages };
        }),
      clearChat: () => set({ messages: [], unreadChat: 0 }),
      setUnreadChat: (n) => set({ unreadChat: n }),
      setActiveTab: (t) => set((s) => ({ activeTab: t, unreadChat: t === 'chat' ? 0 : s.unreadChat })),

      addAlert: (a) =>
        set((s) => {
          let alerts = s.alerts.filter((x) => x.id !== a.id);
          if (a.mtype === 'C' && a.ref !== '-') {
            // a cancel clears only its ref — and a drill cancel may never clear a real alert
            alerts = alerts.map((x) =>
              x.id === a.ref && !(x.mtype === 'A' && a.text.includes('[훈련]')) ? { ...x, cleared: true } : x,
            );
          }
          alerts = [a, ...alerts];
          if (alerts.length > MAX_ALERTS) alerts.length = MAX_ALERTS;
          return { alerts };
        }),
      clearAlert: (id) => set((s) => ({ alerts: s.alerts.map((x) => (x.id === id ? { ...x, cleared: true } : x)) })),

      log: (l) =>
        set((s) => {
          const id = s.consoleSeq + 1;
          const line: ConsoleLine = { id, at: l.at ?? Date.now(), via: l.via, cls: l.cls, text: l.text, hidden: l.hidden };
          const console = [...s.console, line];
          if (console.length > MAX_CONSOLE) console.splice(0, console.length - MAX_CONSOLE);
          return { console, consoleSeq: id };
        }),
      clearConsole: () => set({ console: [] }),
    }),
    {
      name: 'vmesh-store-v1',
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (s) => ({
        settings: s.settings,
        devices: s.devices,
        nodes: s.nodes,
        footprints: s.footprints,
        messages: s.messages.map((m) => ({ ...m, pending: false })),
        alerts: s.alerts,
        collapsed: s.collapsed,
      }),
    },
  ),
);

/** Active (not cleared, not expired) alerts, newest first. */
export function activeAlerts(alerts: AlertItem[], now = Date.now()): AlertItem[] {
  return alerts.filter((a) => !a.cleared && a.mtype !== 'C' && (a.expMin === null || a.at + a.expMin * 60_000 > now));
}
