import React, { useEffect } from 'react';
import { AppState, Platform, Text, useColorScheme } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { NavigationContainer, DarkTheme, DefaultTheme } from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import StatusScreen from './src/ui/screens/StatusScreen';
import NodesScreen from './src/ui/screens/NodesScreen';
import MapScreen from './src/ui/screens/MapScreen';
import ChatScreen from './src/ui/screens/ChatScreen';
import SettingsScreen from './src/ui/screens/SettingsScreen';
import DevicesScreen from './src/ui/screens/DevicesScreen';
import ConsoleScreen from './src/ui/screens/ConsoleScreen';
import CsCalScreen from './src/ui/screens/CsCalScreen';
import RunScreen from './src/ui/screens/RunScreen';
import LinkCheckScreen from './src/ui/screens/LinkCheckScreen';
import AnchorCalibScreen from './src/ui/screens/AnchorCalibScreen';
import { useStore } from './src/store/useStore';
import { useTheme } from './src/ui/theme';
import { initNotifications, AppStateRef } from './src/services/notifications';
import { connections } from './src/ble/connection';
import { startWatchdog, checkLostNodes } from './src/services/watchdog';
import { scheduleBackgroundTask } from './src/services/background';
import { ensureLocationPermission } from './src/services/location';

const Tab = createBottomTabNavigator();
const Stack = createNativeStackNavigator();

function MoreStack() {
  const t = useTheme();
  const opts = { headerStyle: { backgroundColor: t.card }, headerTintColor: t.ink, headerShadowVisible: false };
  return (
    <Stack.Navigator screenOptions={opts}>
      <Stack.Screen name="Settings" component={SettingsScreen} options={{ title: '설정' }} />
      <Stack.Screen name="Devices" component={DevicesScreen} options={{ title: '장치' }} />
      <Stack.Screen name="Console" component={ConsoleScreen} options={{ title: '콘솔' }} />
      <Stack.Screen name="CsCal" component={CsCalScreen} options={{ title: 'CS 거리 보정' }} />
      <Stack.Screen name="LinkCheck" component={LinkCheckScreen} options={{ title: '링크 점검' }} />
      <Stack.Screen name="AnchorCalib" component={AnchorCalibScreen} options={{ title: '앵커 보정' }} />
    </Stack.Navigator>
  );
}

function Icon({ glyph, color }: { glyph: string; color: string }) {
  return <Text style={{ fontSize: 18, color }}>{glyph}</Text>;
}

function useBootstrap() {
  useEffect(() => {
    let alive = true;
    (async () => {
      await initNotifications();
      await ensureLocationPermission();
      if (!alive) return;
      connections.start();
      startWatchdog(() => connections.tick());
      await scheduleBackgroundTask();
    })();
    // the 20 s L2 idle timer and the 5-min liveness check need a tick even in silence
    const fast = setInterval(() => connections.tick(), 5000);
    AppStateRef.current = AppState.currentState;
    const sub = AppState.addEventListener('change', (st) => {
      AppStateRef.current = st;
      console.log(`[app] state → ${st}`);
      useStore.getState().log({ via: 'app', cls: 'sys', text: `[app] ${st}`, hidden: true });
      if (st === 'active') checkLostNodes();
    });
    return () => { alive = false; clearInterval(fast); sub.remove(); };
  }, []);
}

export default function App() {
  useBootstrap();
  const t = useTheme();
  const scheme = useColorScheme();
  const unread = useStore((s) => s.unreadChat);
  const nodes = useStore((s) => s.nodes);
  const setActiveTab = useStore((s) => s.setActiveTab);
  const fieldMode = useStore((s) => s.settings.fieldMode);
  const activeRunId = useStore((s) => s.activeRunId);
  const online = Object.values(nodes).filter((n) => n.online).length;
  const navTheme = scheme === 'dark'
    ? { ...DarkTheme, colors: { ...DarkTheme.colors, background: t.bg, card: t.card, text: t.ink, border: t.line, primary: t.accent } }
    : { ...DefaultTheme, colors: { ...DefaultTheme.colors, background: t.bg, card: t.card, text: t.ink, border: t.line, primary: t.accent } };
  return (
    <SafeAreaProvider>
      <NavigationContainer theme={navTheme}>
        <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
        <Tab.Navigator
          screenListeners={{ state: (e: any) => { const r = e.data?.state; if (r) setActiveTab(r.routeNames[r.index] === '채팅' ? 'chat' : r.routeNames[r.index]); } }}
          screenOptions={{
            headerStyle: { backgroundColor: t.card }, headerShadowVisible: false, headerTintColor: t.ink,
            tabBarStyle: { backgroundColor: t.card, borderTopColor: t.line }, tabBarActiveTintColor: t.accent, tabBarInactiveTintColor: t.sub,
            tabBarLabelStyle: { fontSize: 12, fontWeight: '600' },
          }}
        >
          <Tab.Screen name="상태" component={StatusScreen} options={{ tabBarIcon: ({ color }) => <Icon glyph="◉" color={color} /> }} />
          <Tab.Screen name="주변" component={NodesScreen} options={{ tabBarIcon: ({ color }) => <Icon glyph="⌘" color={color} />, tabBarBadge: online || undefined }} />
          <Tab.Screen name="지도" component={MapScreen} options={{ tabBarIcon: ({ color }) => <Icon glyph="⌖" color={color} /> }} />
          {!fieldMode ? <Tab.Screen name="채팅" component={ChatScreen} options={{ tabBarIcon: ({ color }) => <Icon glyph="✉" color={color} />, tabBarBadge: unread || undefined }} /> : null}
          <Tab.Screen name="실험" component={RunScreen} options={{ tabBarIcon: ({ color }) => <Icon glyph="⏱" color={color} />, tabBarBadge: activeRunId ? '●' : undefined }} />
          <Tab.Screen name="더보기" component={MoreStack} options={{ headerShown: false, tabBarIcon: ({ color }) => <Icon glyph="⋯" color={color} /> }} />
        </Tab.Navigator>
      </NavigationContainer>
    </SafeAreaProvider>
  );
}

export const isAndroid = Platform.OS === 'android';
