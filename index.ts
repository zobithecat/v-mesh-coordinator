import { registerRootComponent } from 'expo';
import notifee, { EventType } from '@notifee/react-native';
import App from './App';
import { registerBackgroundTask } from './src/services/background';

// Android: the foreground service runner keeps the JS runtime alive while a BLE link is
// held in the background. It resolves only when stopForegroundService() is called.
notifee.registerForegroundService(() => new Promise<void>(() => {}));

// Notification taps / dismissals while the app is killed. Nothing to do yet beyond
// consuming the event so notifee doesn't warn.
notifee.onBackgroundEvent(async ({ type }) => {
  if (type === EventType.PRESS || type === EventType.DISMISSED) return;
});

registerBackgroundTask();

registerRootComponent(App);
