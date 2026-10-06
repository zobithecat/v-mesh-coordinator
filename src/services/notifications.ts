import { Platform } from 'react-native';
import notifee, {
  AndroidForegroundServiceType, AndroidImportance, AndroidVisibility, AuthorizationStatus,
} from '@notifee/react-native';
import { MeshNode, AlertItem } from '../store/types';
import { useStore } from '../store/useStore';

const CH = { alerts: 'vmesh-alerts', nodes: 'vmesh-nodes', chat: 'vmesh-chat', link: 'vmesh-link', service: 'vmesh-service' };
const FG_ID = 'vmesh-foreground';

let ready = false;
export async function initNotifications(): Promise<boolean> {
  if (Platform.OS === 'android') {
    await notifee.createChannels([
      { id: CH.alerts, name: '재난경보', importance: AndroidImportance.HIGH, visibility: AndroidVisibility.PUBLIC, vibration: true, bypassDnd: true },
      { id: CH.nodes, name: 'LoRa 노드 발견 / 유실', importance: AndroidImportance.DEFAULT },
      { id: CH.chat, name: '채팅 메시지', importance: AndroidImportance.DEFAULT },
      { id: CH.link, name: 'BLE 연결 상태', importance: AndroidImportance.LOW },
      { id: CH.service, name: '백그라운드 연결 유지', importance: AndroidImportance.MIN, badge: false },
    ]);
  }
  const s = await notifee.requestPermission({ alert: true, sound: true, badge: true, criticalAlert: false });
  ready = s.authorizationStatus >= AuthorizationStatus.AUTHORIZED;
  return ready;
}

async function post(id: string, channel: string, title: string, body: string, opts: { important?: boolean; data?: Record<string, string> } = {}) {
  try {
    await notifee.displayNotification({
      id,
      title,
      body,
      data: opts.data,
      android: {
        channelId: channel,
        smallIcon: 'ic_launcher',
        pressAction: { id: 'default' },
        importance: opts.important ? AndroidImportance.HIGH : undefined,
        timestamp: Date.now(),
        showTimestamp: true,
      },
      ios: {
        sound: 'default',
        interruptionLevel: opts.important ? 'timeSensitive' : 'active',
        foregroundPresentationOptions: { banner: true, sound: opts.important, badge: false, list: true },
      },
    });
  } catch (e) {
    // notifications are best effort; never let them break the BLE path
  }
}

const nodeLabel = (n: MeshNode) => (n.name ? `${n.name} (${n.id})` : n.id);

export const notify = {
  newNode(n: MeshNode, viaName: string) {
    if (!useStore.getState().settings.notifyNewNode) return;
    const hop = n.hops === 0 ? '직접' : n.hops > 0 ? `${n.hops}홉 경유` : '';
    void post(`node-new-${n.id}`, CH.nodes, `새 LoRa 노드: ${nodeLabel(n)}`,
      [n.lastType, hop, n.rssi !== null ? `${n.rssi} dBm` : null, `via ${viaName}`].filter(Boolean).join(' · '));
  },
  nodeLost(n: MeshNode, minutes: number) {
    if (!useStore.getState().settings.notifyNodeLost) return;
    void post(`node-lost-${n.id}`, CH.nodes, `노드 연결 끊김: ${nodeLabel(n)}`,
      `${minutes}분간 heartbeat/프레임 없음 · 마지막 ${new Date(n.lastSeen).toLocaleTimeString('ko-KR')}`);
  },
  nodeBack(n: MeshNode) {
    if (!useStore.getState().settings.notifyNodeLost) return;
    void post(`node-lost-${n.id}`, CH.nodes, `노드 복귀: ${nodeLabel(n)}`, `${n.lastType} 수신 · 다시 들립니다`);
  },
  alert(a: AlertItem) {
    if (!useStore.getState().settings.notifyAlert) return;
    const drill = a.mtype === 'T';
    const kind = a.mtype === 'C' ? '경보 해제' : a.mtype === 'U' ? '경보 갱신' : drill ? '[훈련] 경보' : '재난경보';
    // a drill must never fire real-alert escalation (PROTOCOL §5 v1.9)
    void post(`alert-${a.id}`, CH.alerts, `${kind} · 심각도 ${a.sev} · 구역 ${a.area}`, `${a.text} (${a.from})`, { important: !drill && a.mtype !== 'C' });
  },
  chat(from: string, text: string) {
    if (!useStore.getState().settings.notifyChat) return;
    void post(`chat-${Date.now()}`, CH.chat, from, text);
  },
  link(name: string, connected: boolean) {
    if (!useStore.getState().settings.notifyLink) return;
    void post(`link-${name}`, CH.link, connected ? `${name} 연결됨` : `${name} 연결 끊김`,
      connected ? '메시 라인을 백그라운드에서도 받습니다' : '장치가 다시 보이면 자동으로 재연결합니다');
  },
};

/** Android: hold a foreground service while any link is wanted, so JS stays alive in the background. */
let fgOn = false;
export async function setForegroundService(on: boolean, body: string): Promise<void> {
  if (Platform.OS !== 'android') return;
  try {
    if (on) {
      await notifee.displayNotification({
        id: FG_ID,
        title: 'V-Mesh 연결 유지 중',
        body,
        android: {
          channelId: CH.service,
          asForegroundService: true,
          foregroundServiceTypes: [AndroidForegroundServiceType.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE],
          ongoing: true,
          onlyAlertOnce: true,
          smallIcon: 'ic_launcher',
          pressAction: { id: 'default' },
        },
      });
      fgOn = true;
    } else if (fgOn) {
      await notifee.stopForegroundService();
      await notifee.cancelNotification(FG_ID);
      fgOn = false;
    }
  } catch (e) { /* best effort */ }
}
