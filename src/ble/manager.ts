import { BleManager, BleRestoredState } from 'react-native-ble-plx';

// One BleManager for the whole app. restoreStateIdentifier is what lets iOS relaunch us in
// the background when a pending connection completes or a subscribed characteristic notifies.
let restored: BleRestoredState | null = null;
let restoreListeners: Array<(s: BleRestoredState) => void> = [];

export const bleManager = new BleManager({
  restoreStateIdentifier: 'vmesh-ble-central',
  restoreStateFunction: (state) => {
    if (!state) return;
    restored = state;
    restoreListeners.forEach((l) => l(state));
  },
});

export function onRestoredState(l: (s: BleRestoredState) => void): () => void {
  if (restored) l(restored);
  restoreListeners.push(l);
  return () => { restoreListeners = restoreListeners.filter((x) => x !== l); };
}
