import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import MapView, { Callout, Marker, PROVIDER_DEFAULT, PROVIDER_GOOGLE } from 'react-native-maps';
import { useStore } from '../../store/useStore';
import { Btn } from '../components/Base';
import { ago, useTheme } from '../theme';
import { describeNode, nodeTitle } from '../components/NodeRow';
import { positionForPin } from '../../services/location';

export default function MapScreen() {
  const t = useTheme();
  const nodes = useStore((s) => s.nodes);
  const setNodeLocation = useStore((s) => s.setNodeLocation);
  const mapRef = useRef<MapView>(null);
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 5000); return () => clearInterval(i); }, []);
  const pinned = useMemo(() => Object.values(nodes).filter((n) => n.lat !== null && n.lon !== null), [nodes]);
  const unpinned = useMemo(() => Object.values(nodes).filter((n) => n.lat === null), [nodes]);

  const [me, setMe] = useState<{ lat: number; lon: number } | null>(null);
  const [mapReady, setMapReady] = useState(false);

  // First load: find the phone, then frame it together with whatever pins exist.
  useEffect(() => {
    let alive = true;
    positionForPin().then((pos) => { if (alive && pos) setMe(pos); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const coords = pinned.map((n) => ({ latitude: n.lat!, longitude: n.lon! }));
    if (me) coords.push({ latitude: me.lat, longitude: me.lon });
    if (coords.length === 0) return;
    if (coords.length === 1) {
      map.animateToRegion({ ...coords[0], latitudeDelta: 0.01, longitudeDelta: 0.01 }, 600);
    } else {
      map.fitToCoordinates(coords, { edgePadding: { top: 80, right: 60, bottom: 160, left: 60 }, animated: true });
    }
  }, [pinned.length, me, mapReady]);

  const pinHere = async () => {
    const pos = await positionForPin();
    if (!pos) return;
    unpinned.forEach((n) => setNodeLocation(n.id, pos.lat, pos.lon, 'phone'));
  };

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <MapView
        ref={mapRef}
        style={StyleSheet.absoluteFill}
        provider={Platform.OS === 'android' ? PROVIDER_GOOGLE : PROVIDER_DEFAULT}
        showsUserLocation
        showsMyLocationButton
        onMapReady={() => setMapReady(true)}
        userInterfaceStyle={t.dark ? 'dark' : 'light'}
        initialRegion={{ latitude: 37.5665, longitude: 126.978, latitudeDelta: 0.08, longitudeDelta: 0.08 }}
      >
        {pinned.map((n) => {
          const d = describeNode(n);
          const hot = d.tags.some((x) => x.hot);
          return (
            <Marker key={n.id} coordinate={{ latitude: n.lat!, longitude: n.lon! }}
              pinColor={!n.online ? 'gray' : hot ? 'red' : n.locSource === 'beacon' ? 'blue' : 'green'}
              title={`${nodeTitle(n)} · ${n.id}`} description={`${ago(n.lastSeen, now)} · ${n.lastType}${n.online ? '' : ' · 끊김'}`}>
              <Callout tooltip={false}>
                <View style={{ maxWidth: 240, padding: 4 }}>
                  <Text style={{ fontWeight: '700' }}>{nodeTitle(n)} · {n.id}</Text>
                  <Text style={{ fontSize: 12 }}>{d.tags.map((x) => x.text).join(' · ')}{d.text ? `\n${d.text}` : ''}</Text>
                  <Text style={{ fontSize: 12, color: '#666' }}>
                    {ago(n.lastSeen, now)} · {n.lastType}{n.online ? '' : ' · 끊김'}{'\n'}
                    {n.locSource === 'beacon' ? '라우터 비콘 위치' : '발견 당시 폰 위치'}{n.locAt ? ` · ${ago(n.locAt, now)}` : ''}
                  </Text>
                </View>
              </Callout>
            </Marker>
          );
        })}
      </MapView>
      <View style={[s.panel, { backgroundColor: t.card, borderColor: t.line }]}>
        <Text style={{ color: t.ink, fontWeight: '600' }}>핀 {pinned.length}개{unpinned.length ? ` · 위치 없는 노드 ${unpinned.length}개` : ''}</Text>
        <Text style={{ color: t.sub, fontSize: 12, marginTop: 2 }}>
          새 노드는 처음 들린 순간의 폰 위치에 꽂힙니다. 라우터(!RB)는 자기 좌표를 비콘에 싣고, 그 값이 있으면 그걸 씁니다.
        </Text>
        {unpinned.length ? <Btn label="위치 없는 노드를 현재 위치에 핀" ghost small style={{ marginTop: 8 }} onPress={pinHere} /> : null}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  panel: { position: 'absolute', left: 12, right: 12, bottom: 12, borderRadius: 12, borderWidth: 1, padding: 12 },
});
