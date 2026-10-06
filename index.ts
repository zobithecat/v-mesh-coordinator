import { registerRootComponent } from 'expo';
import notifee, { EventType } from '@notifee/react-native';
import App from './App';
import { registerBackgroundTask } from './src/services/background';

// Android: the foreground service runner keeps the JS runtime alive while a BLE link is
// held in the background. It resolves only when stopForegroundService() is called.
notifee.registerForegroundService(() => new Promise<void>(() => {}));

// Notification events. BOTH handlers must exist: notifee emits a core event to JS for every
// delivery / press / dismissal, and in a debug build RCTEventEmitter *asserts* (SIGABRT) when
// an event is sent with no JS listener registered. The app crashed exactly this way the moment
// notifications started reaching the notification center (2026-10-06 16:18, crash report
// VMesh-2026-10-06-161811.ips: NotifeeApiModule sendNotifeeCoreEvent → RCTEventEmitter assert).
notifee.onForegroundEvent(({ type, detail }) => {
  if (type === EventType.PRESS) console.log(`[notify] pressed: ${detail.notification?.id ?? '?'}`);
});
notifee.onBackgroundEvent(async ({ type }) => {
  if (type === EventType.PRESS || type === EventType.DISMISSED) return;
});

registerBackgroundTask();

registerRootComponent(App);
