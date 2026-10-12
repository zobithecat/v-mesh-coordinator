// Proximity beeper: a Geiger counter for one node. Every direct frame from the chosen node
// carries an RSSI (vehicle / Profile B path only — the T-Deck gateway strips it); the beep
// period shrinks as the RSSI climbs, so the operator walking toward (or away from) the
// gateway hears the distance without looking at the phone. Silent at/below `farDbm`,
// fastest at/above `nearDbm`, and silent again when no frame has arrived for a while.
// Foreground only: the beep loop is a JS timer, which iOS stops with the app.
import { Vibration } from 'react-native';
import { createAudioPlayer, setAudioModeAsync, AudioPlayer } from 'expo-audio';
import { useStore } from '../store/useStore';

export const BEEP_FASTEST_MS = 150;
export const BEEP_SLOWEST_MS = 2000;
export const BEEP_STALE_MS = 20_000; // no frame for this long → stop (the node is gone, not far)

/** Beep period for an RSSI, or null for silence. Linear in dBm between far and near. Pure. */
export function beepPeriodMs(rssi: number, farDbm: number, nearDbm: number): number | null {
  if (nearDbm <= farDbm) return rssi >= nearDbm ? BEEP_FASTEST_MS : null;
  if (rssi <= farDbm) return null;
  if (rssi >= nearDbm) return BEEP_FASTEST_MS;
  const k = (rssi - farDbm) / (nearDbm - farDbm); // 0 far … 1 near
  return Math.round(BEEP_SLOWEST_MS - k * (BEEP_SLOWEST_MS - BEEP_FASTEST_MS));
}

let player: AudioPlayer | null = null;
let audioReady = false;
async function ensureAudio(): Promise<void> {
  if (player) return;
  try {
    await setAudioModeAsync({ playsInSilentMode: true, interruptionMode: 'mixWithOthers', shouldPlayInBackground: false });
    player = createAudioPlayer(require('../../assets/beep.wav'));
    player.volume = 1;
    audioReady = true;
  } catch (e: any) {
    audioReady = false;
    console.log(`[beep] audio unavailable, vibration only: ${e?.message ?? e}`);
  }
}

function beepOnce() {
  if (audioReady && player) {
    try { const p = player; void p.seekTo(0).then(() => p.play()).catch(() => Vibration.vibrate(40)); return; } catch { /* fall through */ }
  }
  Vibration.vibrate(40);
}

let lastRssi: number | null = null;
let lastAt = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
let running = false;

function schedule(ms: number) {
  if (timer) clearTimeout(timer);
  timer = setTimeout(loop, ms);
}

function loop() {
  timer = null;
  const { gwBeep } = useStore.getState().settings;
  if (!running || !gwBeep.enabled || lastRssi === null || Date.now() - lastAt > BEEP_STALE_MS) {
    // stale or disabled: stay quiet but keep polling slowly so a fresh frame restarts us
    if (running) schedule(500);
    return;
  }
  const period = beepPeriodMs(lastRssi, gwBeep.farDbm, gwBeep.nearDbm);
  if (period === null) { schedule(500); return; }
  beepOnce();
  schedule(period);
}

export const proximity = {
  /** Every frame with a direct RSSI goes through here; only the chosen node is kept. */
  onFrame(nodeId: string, rssi: number | null | undefined, ageS = 0): void {
    if (rssi === null || rssi === undefined || ageS > 5) return;
    const { gwBeep } = useStore.getState().settings;
    if (!gwBeep.enabled || gwBeep.nodeId !== nodeId) return;
    lastRssi = rssi;
    lastAt = Date.now();
    if (!running) { running = true; void ensureAudio().then(() => loop()); }
    else if (!timer) loop();
  },
  /** Settings changed (toggle / node): forget the last reading so the old node cannot keep beeping. */
  reset(): void {
    lastRssi = null; lastAt = 0;
    if (timer) { clearTimeout(timer); timer = null; }
    running = false;
  },
  /** One beep now — for the settings screen's "test" button. */
  async test(): Promise<void> { await ensureAudio(); beepOnce(); },
  /** For the UI: the period currently in use, or null while silent. */
  current(): { rssi: number | null; periodMs: number | null; fresh: boolean } {
    const { gwBeep } = useStore.getState().settings;
    const fresh = lastRssi !== null && Date.now() - lastAt <= BEEP_STALE_MS;
    return { rssi: lastRssi, periodMs: fresh && lastRssi !== null ? beepPeriodMs(lastRssi, gwBeep.farDbm, gwBeep.nearDbm) : null, fresh };
  },
};
