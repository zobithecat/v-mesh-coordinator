// Expo config plugin: declare notifee's foreground service with the connectedDevice type
// so Android keeps the BLE link (and our JS) alive while the app is in the background.
const { withAndroidManifest, AndroidConfig } = require('@expo/config-plugins');

module.exports = function withNotifeeForegroundService(config) {
  return withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults;
    AndroidConfig.Manifest.ensureToolsAvailable(manifest);
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(manifest);
    app.service = app.service || [];
    const name = 'app.notifee.core.ForegroundService';
    if (!app.service.find((s) => s.$['android:name'] === name)) {
      app.service.push({
        $: {
          'android:name': name,
          'android:foregroundServiceType': 'connectedDevice',
          'android:exported': 'false',
          'tools:replace': 'android:foregroundServiceType',
        },
      });
    }
    return cfg;
  });
};
