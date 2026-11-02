import { Platform } from 'react-native';
import notifee, {
  AndroidForegroundServiceType, AndroidImportance, AndroidVisibility, AuthorizationStatus, TimestampTrigger, TriggerType,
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
  diag(`알림 권한: ${AuthorizationStatus[s.authorizationStatus] ?? s.authorizationStatus}`, ready ? 'sys' : 'err');
  return ready;
}

/** Diagnostics go to the in-app console AND the native log (visible in Metro / idevicesyslog). */
function diag(text: string, cls: 'sys' | 'err' = 'sys') {
  console.log(`[notify] ${text}`);
  try { useStore.getState().log({ via: 'app', cls, text: `[notify] ${text}`, hidden: false }); } catch { /* store not ready */ }
}

async function post(id: string, channel: string, title: string, body: string, opts: { important?: boolean; data?: Record<string, string> } = {}) {
  try {
    // notifee validates with hasOwnProperty: a key that is PRESENT with an undefined value is
    // rejected ("'…foregroundPresentationOptions.sound' expected a boolean value") — and that
    // threw on every non-important notification, silently, until 2026-10-06. Never pass
    // undefined-valued keys; build the optional parts conditionally.
    const important = !!opts.important;
    await notifee.displayNotification({
      id,
      title,
      body,
      ...(opts.data ? { data: opts.data } : {}),
      android: {
        channelId: channel,
        smallIcon: 'ic_launcher',
        pressAction: { id: 'default' },
        ...(important ? { importance: AndroidImportance.HIGH } : {}),
        timestamp: Date.now(),
        showTimestamp: true,
      },
      ios: {
        sound: 'default',
        interruptionLevel: important ? 'timeSensitive' : 'active',
        foregroundPresentationOptions: { banner: true, sound: important, badge: false, list: true },
      },
    });
    diag(`표시: ${title} (${AppStateRef.current})`);
  } catch (e: any) {
    // notifications are best effort; never let them break the BLE path — but say so
    diag(`표시 실패: ${title} — ${e?.message ?? e}`, 'err');
  }
}

export const AppStateRef = { current: 'unknown' as string };

/**
 * Background self-test. Two notifications: one from a JS timer (proves the JS runtime is
 * still executing while the app is backgrounded) and one scheduled by the OS (proves the
 * notification permission / channel itself). Put the app in the background right after
 * pressing the button; which of the two arrives tells which layer is broken.
 */
export async function runBackgroundSelfTest(): Promise<void> {
  const t0 = Date.now();
  diag('자가 진단 시작 — 지금 앱을 백그라운드로 보내세요 (JS 타이머 15 s, OS 예약 25 s)');
  setTimeout(() => {
    void post(`selftest-js-${t0}`, CH.link, 'V-Mesh 자가 진단 ①', `JS 타이머 15 s 뒤 — JS가 백그라운드에서 돌고 있습니다 (${AppStateRef.current})`);
  }, 15_000);
  try {
    const trigger: TimestampTrigger = { type: TriggerType.TIMESTAMP, timestamp: t0 + 25_000 };
    await notifee.createTriggerNotification(
      { id: `selftest-os-${t0}`, title: 'V-Mesh 자가 진단 ②', body: 'OS 예약 25 s 뒤 — 알림 권한·채널은 정상입니다',
        android: { channelId: CH.link, smallIcon: 'ic_launcher', pressAction: { id: 'default' } }, ios: { sound: 'default' } },
      trigger,
    );
    diag('OS 예약 알림 등록됨');
  } catch (e: any) { diag(`OS 예약 알림 등록 실패: ${e?.message ?? e}`, 'err'); }
}

const nodeLabel = (n: MeshNode) => (n.name ? `${n.name} (${n.id})` : n.id);

export const notify = {
  /** A !SOS distress call (new, or a copy after silence). Time-sensitive like a real alert. */
  sos(from: string, text: string, where: string | null) {
    void post(`sos-${from}`, CH.alerts, `🆘 구조 요청: ${from}`, `${text || '(내용 없음)'}${where ? ` · ${where}` : ''}`, { important: true });
  },
  /** The fleet moved profiles (SOS ↔ normal). */
  profile(name: string, profile: 'normal' | 'sos', by: string) {
    void post(`profile-${name}`, CH.link, profile === 'sos' ? `${name}: SOS 프로파일로 전환` : `${name}: 정상 프로파일 복귀`,
      profile === 'sos' ? `최대 출력·SF12. 채팅 없음, !SOS/!EM/!POS/!AL만 (${by})` : `by ${by}`, { important: profile === 'sos' });
  },
  newNode(n: MeshNode, viaName: string) {
    if (!useStore.getState().settings.notifyNewNode) return;
    const hop = n.hops === 0 ? '직접' : n.hops > 0 ? `${n.hops}홉 경유` : '';
    void post(`node-new-${n.id}`, CH.nodes, `새 LoRa 노드: ${nodeLabel(n)}`,
      [n.lastType, hop, n.rssi !== null ? `${n.rssi} dBm` : null, `via ${viaName}`].filter(Boolean).join(' · '));
  },
  nodeLost(n: MeshNode, minutes: number) {
    if (!useStore.getState().settings.notifyNodeLost) return;
    void notifee.cancelTriggerNotification('dead-nodes').catch(() => {});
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
  /** Link monitor (PING every N s until stopped): the peer stopped answering, or answers again. */
  linkMonitor(self: string, dst: string, ok: boolean, detail: string) {
    void post(`linkmon-${self}-${dst}`, CH.link, ok ? `링크 감시 ${self} ↔ ${dst}: 다시 응답` : `링크 감시 ${self} ↔ ${dst}: 응답 없음`, detail, { important: !ok });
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
