import * as Location from 'expo-location';

let granted: boolean | null = null;

export async function ensureLocationPermission(): Promise<boolean> {
  if (granted !== null) return granted;
  try {
    const { status } = await Location.requestForegroundPermissionsAsync();
    granted = status === 'granted';
  } catch { granted = false; }
  return granted;
}

/** Where the phone is right now, cheap first (last known), then a bounded fresh fix. */
export interface PhoneFix { lat: number; lon: number; acc: number | null; at: number }

export async function positionForPin(): Promise<PhoneFix | null> {
  if (!(await ensureLocationPermission())) return null;
  try {
    const last = await Location.getLastKnownPositionAsync({ maxAge: 120_000, requiredAccuracy: 200 });
    if (last) return { lat: last.coords.latitude, lon: last.coords.longitude, acc: last.coords.accuracy ?? null, at: last.timestamp };
  } catch { /* fall through */ }
  try {
    const fresh = await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
      new Promise<null>((r) => setTimeout(() => r(null), 8000)),
    ]);
    if (fresh) return { lat: fresh.coords.latitude, lon: fresh.coords.longitude, acc: fresh.coords.accuracy ?? null, at: fresh.timestamp };
  } catch { /* give up */ }
  return null;
}

/** `POS <lat> <lon> [acc] [1]` as BLE_LINK v1.2 wants it. */
export const posVerb = (f: PhoneFix, now = false) =>
  `POS ${f.lat.toFixed(5)} ${f.lon.toFixed(5)} ${f.acc !== null ? Math.round(f.acc) : '-'}${now ? ' 1' : ''}`;
