// Field-test sender: one !TX probe every `plan.intervalMs` through the run's link until
// `plan.count` is reached or the operator stops it.
//
// Why a chat and not an L1 line: no firmware has an L1 send verb. Profile B `MSG` always
// prefixes "[<id>] " and frames [SOF]…[EOF]; the T-Deck TX characteristic refuses any line
// starting with '!' (t-deck-os main.cpp "[gw] refused"). So the probe goes out as the body of
// an ordinary L2 message — "[P50] !TX\t…" on the air — and receivers pick it out of the chat
// body (services/coordinator.ts). Three frames per probe ([SOF], one ≤ 60 B chunk, [EOF]);
// a firmware `L1 <line>` verb would cut that to one — see README "펌웨어 요구사항".
//
// iOS stops JS timers the moment the app leaves the foreground, so a tx run holds the
// screen awake (expo-keep-awake) and pauses, with a marker, if the operator switches away.
import { AppState, AppStateStatus } from 'react-native';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { connections } from '../ble/connection';
import { useStore } from '../store/useStore';
import { Run } from '../store/types';
import { formatTx } from '../protocol/l1';
import { utf8Len } from '../protocol/mesh';
import { positionForPin } from '../services/location';

const KEEP_AWAKE_TAG = 'vmesh-run';

let timer: ReturnType<typeof setTimeout> | null = null;
let current: Run | null = null;
let seq = 0;
let unsubErr: (() => void) | null = null;
let appStateSub: { remove(): void } | null = null;
let paused = false;

const S = () => useStore.getState();

function clearTimer() { if (timer) { clearTimeout(timer); timer = null; } }

async function sendOne(run: Run): Promise<void> {
  const link = connections.link(run.via);
  if (!link) throw new Error('링크가 끊겼습니다');
  const fix = await positionForPin();
  const line = formatTx({
    run: run.id, seq, ts: Math.floor(Date.now() / 1000),
    lat: fix?.lat ?? null, lon: fix?.lon ?? null, pwr: run.plan.pwrDbm,
  });
  // PROTOCOL ≥ 1.26 firmware takes the typed TX verb and emits one L1 frame; older firmware
  // gets the line as a chat body ([SOF]·[P50] !TX…·[EOF], three frames).
  const proto = parseFloat(String(S().links[run.via]?.vehicle?.hello?.proto ?? '0'));
  const l1 = link.kind === 'vehicle' && proto >= 1.26;
  if (l1) {
    const pos = fix ? ` ${fix.lat.toFixed(5)} ${fix.lon.toFixed(5)}` : '';
    await link.command(`TX ${run.id} ${seq}${pos}${run.plan.pwrDbm !== null ? ` ${run.plan.pwrDbm}` : ''}`);
  } else {
    await link.sendChat(line);
  }
  S().addTx({ run: run.id, seq, at: Date.now(), lat: fix?.lat ?? null, lon: fix?.lon ?? null, pwr: run.plan.pwrDbm, via: run.via, mode: l1 ? 'l1' : 'chat' });
  S().log({ via: run.via, cls: 'me', text: `${l1 ? '(TX verb) ' : ''}${line}`, hidden: true });
  S().setTxState((p) => (p && p.runId === run.id ? { ...p, seq, sent: p.sent + 1, lineBytes: utf8Len(line) } : p));
}

function tick() {
  timer = null;
  const run = current;
  if (!run || paused) return;
  if (seq >= run.plan.count) { void runner.stop(true); return; }
  seq++;
  const startedAt = Date.now();
  void sendOne(run)
    .catch((e: any) => {
      S().setTxState((p) => (p && p.runId === run.id ? { ...p, errors: p.errors + 1, lastErr: e?.message ?? String(e) } : p));
      S().log({ via: run.via, cls: 'err', text: `!TX #${seq} 전송 실패: ${e?.message ?? e}`, hidden: false });
    })
    .finally(() => {
      if (current !== run || paused) return;
      const next = Math.max(50, run.plan.intervalMs - (Date.now() - startedAt));
      S().setTxState((p) => (p && p.runId === run.id ? { ...p, nextAt: Date.now() + next } : p));
      timer = setTimeout(tick, next);
    });
}

function onAppState(st: AppStateStatus) {
  const run = current;
  if (!run) return;
  if (st !== 'active' && !paused) {
    paused = true;
    clearTimer();
    S().addMarker({ run: run.id, at: Date.now(), kind: 'note', text: '앱 백그라운드 — 송신 일시정지' });
  } else if (st === 'active' && paused) {
    paused = false;
    S().addMarker({ run: run.id, at: Date.now(), kind: 'note', text: '앱 복귀 — 송신 재개' });
    timer = setTimeout(tick, 200);
  }
}

export const runner = {
  /** Start sending for an already-started run (store.activeRunId === run.id, role 'tx'). */
  async startTx(run: Run): Promise<void> {
    if (current) await runner.stop(false);
    const link = connections.link(run.via);
    if (!link) throw new Error('선택한 장치가 연결돼 있지 않습니다');
    if (link.kind === 'tdeck') throw new Error("T-Deck은 '!'로 시작하는 줄을 거부합니다 — 송신 역할은 마스크 노드/페이저(Profile B)에서");
    current = run;
    seq = 0;
    paused = false;
    S().setTxState({ runId: run.id, seq: 0, sent: 0, errors: 0, lastErr: null, nextAt: Date.now(), lineBytes: 0 });
    // the node's `err` replies (queue full, unknown verb) count as failures of the probe in flight
    let lastErrAt = S().links[run.via]?.vehicle?.lastCmdErr?.at ?? 0;
    unsubErr = useStore.subscribe((s) => {
      const e = s.links[run.via]?.vehicle?.lastCmdErr;
      if (e && e.at !== lastErrAt) {
        lastErrAt = e.at;
        s.setTxState((p) => (p && p.runId === run.id ? { ...p, errors: p.errors + 1, lastErr: e.s } : p));
      }
    });
    appStateSub = AppState.addEventListener('change', onAppState);
    try { await activateKeepAwakeAsync(KEEP_AWAKE_TAG); } catch { /* not fatal */ }
    if (run.plan.pwrDbm !== null) {
      // the firmware may not know PWR yet: its `err` shows up in lastCmdErr and the status card
      try { await link.command(`PWR ${run.plan.pwrDbm}`); } catch { /* best effort */ }
    }
    timer = setTimeout(tick, 300);
  },

  /** Stop sending; `complete` = the plan finished (the run is ended in the store either way). */
  async stop(complete: boolean): Promise<void> {
    const run = current;
    clearTimer();
    current = null;
    paused = false;
    unsubErr?.(); unsubErr = null;
    appStateSub?.remove(); appStateSub = null;
    try { deactivateKeepAwake(KEEP_AWAKE_TAG); } catch { /* not held */ }
    if (run) {
      S().log({ via: run.via, cls: 'sys', text: `런 ${run.id} 송신 ${complete ? '완료' : '중지'} (${seq}/${run.plan.count})`, hidden: false });
      S().endRun(run.id);
    }
  },

  isRunning(): boolean { return current !== null; },
  runId(): string | null { return current?.id ?? null; },
};

/** Clock offset against a public HTTPS server's Date header (1 s resolution), null without network. */
export async function measureNtpOffsetMs(timeoutMs = 3000): Promise<number | null> {
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeoutMs);
    const t0 = Date.now();
    const res = await fetch('https://www.google.com/generate_204', { method: 'HEAD', signal: ctl.signal, cache: 'no-store' });
    const t1 = Date.now();
    clearTimeout(t);
    const d = res.headers.get('date');
    if (!d) return null;
    const server = Date.parse(d);
    if (!Number.isFinite(server)) return null;
    return Math.round(server - (t0 + t1) / 2);
  } catch { return null; }
}
