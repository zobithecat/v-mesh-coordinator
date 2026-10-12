import { useStore } from '../store/useStore';
import { notify } from './notifications';
import { deadman } from './deadman';

/**
 * Node liveness: HB is every 60 s (PROTOCOL §5), so N minutes of silence from a node we had
 * been hearing means it (or our path to it) is gone. Runs from a timer while JS is alive and
 * from the background task when it is not.
 */
export function checkLostNodes(now = Date.now()): string[] {
  const st = useStore.getState();
  const limit = Math.max(1, st.settings.lostAfterMin) * 60_000;
  const lost: string[] = [];
  // No gateway connected → silence says nothing about the nodes; the link-lost notification
  // already covered it. Resume judging once a link is back.
  if (!Object.values(st.links).some((l) => l.state === 'connected')) return lost;
  for (const n of Object.values(st.nodes)) {
    if (!n.online) continue;
    if (now - n.lastSeen > limit) {
      st.markNodeLost(n.id, now);
      // a field-test run (or field mode) turns a lost node into a log line, not a push
      if (st.activeRunId || st.settings.fieldMode) st.log({ via: 'app', cls: 'sys', text: `[런] 노드 ${n.id} ${st.settings.lostAfterMin}분 무음 — 알림 억제`, hidden: false });
      else notify.nodeLost(n, st.settings.lostAfterMin);
      lost.push(n.id);
    }
  }
  if (lost.length) void deadman.nodesChanged();
  return lost;
}

let timer: ReturnType<typeof setInterval> | null = null;
export function startWatchdog(onTick?: () => void): void {
  if (timer) return;
  timer = setInterval(() => {
    checkLostNodes();
    onTick?.();
  }, 15_000);
}
export function stopWatchdog(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
