// Dead-man switches: notifications the OS fires on our behalf while the app is suspended.
//
// iOS only wakes a bluetooth-central app for BLE events. When the link dies (or simply
// goes quiet) there are no more events, the process is suspended within seconds, and
// every JS timer stops with it — including the one that would have said "the link died".
// Measured 2026-10-06: the vehicle pager dropped at the moment the app was backgrounded;
// a JS setTimeout(15 s) never fired, an OS-scheduled trigger at 25 s did.
//
// So the OS holds the alarm. Every incoming BLE event pushes the link alarm further out;
// every node-table update re-aims the node alarm at the first node that will cross the
// silence threshold. If the app is alive when the moment comes, the JS watchdog posts the
// same notification id first and the trigger is replaced or cancelled; if it is not, the
// trigger fires on time. Either way exactly one notification arrives.
import notifee, { TimestampTrigger, TriggerType, AndroidImportance } from '@notifee/react-native';
import { AppState } from 'react-native';
import { useStore } from '../store/useStore';

const CH_LINK = 'vmesh-link';
const CH_NODES = 'vmesh-nodes';
const LINK_GRACE_MS = 60_000; // > 10× the slowest status cadence (pager st 5 s, T-Deck 2 s)
const RESCHEDULE_SLACK_MS = 20_000; // don't touch the OS for shifts smaller than this

const linkFire = new Map<string, number>();
let nodesFire = 0;
let nodesKey = '';

const linkId = (deviceId: string) => `dead-link-${deviceId}`;
const NODES_ID = 'dead-nodes';

async function schedule(id: string, channel: string, at: number, title: string, body: string, important = false) {
  const trigger: TimestampTrigger = { type: TriggerType.TIMESTAMP, timestamp: Math.max(at, Date.now() + 1000) };
  await notifee.createTriggerNotification(
    {
      id, title, body,
      android: { channelId: channel, smallIcon: 'ic_launcher', pressAction: { id: 'default' }, ...(important ? { importance: AndroidImportance.HIGH } : {}) },
      ios: { sound: 'default', interruptionLevel: 'active' },
    },
    trigger,
  );
}

export const deadman = {
  /** Call on every BLE event from a link: the link is alive, push its alarm out. */
  async linkAlive(deviceId: string, name: string): Promise<void> {
    const st = useStore.getState();
    if (!st.settings.notifyLink || st.settings.fieldMode) return;
    const want = Date.now() + LINK_GRACE_MS;
    const cur = linkFire.get(deviceId) ?? 0;
    if (want - cur < RESCHEDULE_SLACK_MS && cur > Date.now()) return;
    linkFire.set(deviceId, want);
    try {
      await schedule(linkId(deviceId), CH_LINK, want, `${name} 연결 끊김`,
        '1분 넘게 BLE 데이터가 없습니다. 장치가 다시 보이면 자동으로 재연결합니다.');
    } catch { /* best effort */ }
  },

  /** The link is known to be down (we posted the real notification) or no longer wanted. */
  async linkDown(deviceId: string): Promise<void> {
    linkFire.delete(deviceId);
    try { await notifee.cancelTriggerNotification(linkId(deviceId)); } catch { /* none pending */ }
  },

  /** Re-aim the node alarm at the first online node that will cross the silence threshold. */
  async nodesChanged(): Promise<void> {
    const st = useStore.getState();
    if (!st.settings.notifyNodeLost) return;
    const limit = Math.max(1, st.settings.lostAfterMin) * 60_000;
    // field mode / a running test: nothing is "lost", the operator is holding the radios
    const online = st.settings.fieldMode || st.activeRunId ? [] : Object.values(st.nodes).filter((n) => n.online);
    if (online.length === 0) {
      if (nodesFire) { nodesFire = 0; nodesKey = ''; try { await notifee.cancelTriggerNotification(NODES_ID); } catch { /* none */ } }
      return;
    }
    const first = online.reduce((a, b) => (a.lastSeen < b.lastSeen ? a : b));
    const at = first.lastSeen + limit;
    // every node due within 30 s of the first one goes into the same alarm
    const due = online.filter((n) => n.lastSeen + limit - at < 30_000).map((n) => (n.name ? `${n.name} (${n.id})` : n.id));
    const key = `${at}|${due.join(',')}`;
    if (key === nodesKey && Math.abs(at - nodesFire) < RESCHEDULE_SLACK_MS) return;
    nodesKey = key; nodesFire = at;
    try {
      await schedule(NODES_ID, CH_NODES, at,
        due.length === 1 ? `노드 연결 끊김: ${due[0]}` : `노드 ${due.length}개 연결 끊김`,
        `${st.settings.lostAfterMin}분간 heartbeat/프레임 없음 · ${due.join(', ')}`);
    } catch { /* best effort */ }
  },

  /** Nothing is listening (no link): a node alarm would be noise — the link alarm already fired. */
  async nodesSilence(): Promise<void> {
    nodesFire = 0; nodesKey = '';
    try { await notifee.cancelTriggerNotification(NODES_ID); } catch { /* none */ }
  },
};

/** Re-arm after a foreground return (the watchdog may have consumed alarms while we were up). */
AppState.addEventListener('change', (s) => { if (s === 'active') void deadman.nodesChanged(); });
