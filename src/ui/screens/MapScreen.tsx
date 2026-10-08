import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import MapView, { Callout, Circle, Marker, MapMarker, PROVIDER_DEFAULT, PROVIDER_GOOGLE } from 'react-native-maps';
import { useStore } from '../../store/useStore';
import { Btn } from '../components/Base';
import { ago, useTheme } from '../theme';
import { describeNode, nodeTitle } from '../components/NodeRow';
import { positionForPin } from '../../services/location';
import { footStats, footprintsCsv, fmtDist } from '../../services/footprint';
import { shareTextFile } from '../../services/exportFile';
import { parseRB } from '../../protocol/l1';

export default function MapScreen() {
  const t = useTheme();
  const nodes = useStore((s) => s.nodes);
  const footprints = useStore((s) => s.footprints);
  const devices = useStore((s) => s.devices);
  const links = useStore((s) => s.links);
  const setNodeLocation = useStore((s) => s.setNodeLocation);
  const mapRef = useRef<MapView>(null);
  const markerRefs = useRef<Record<string, MapMarker | null>>({});
  const [listOpen, setListOpen] = useState(true);
  const [selected, setSelected] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 5000); return () => clearInterval(i); }, []);
  const pinned = useMemo(() => Object.values(nodes).filter((n) => n.lat !== null && n.lon !== null), [nodes]);
  const gateways = useMemo(() => Object.values(devices).filter((d) => d.lastPos), [devices]);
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
    gateways.forEach((d) => coords.push({ latitude: d.lastPos!.lat, longitude: d.lastPos!.lon }));
    if (me) coords.push({ latitude: me.lat, longitude: me.lon });
    if (coords.length === 0) return;
    if (coords.length === 1) {
      map.animateToRegion({ ...coords[0], latitudeDelta: 0.01, longitudeDelta: 0.01 }, 600);
    } else {
      map.fitToCoordinates(coords, { edgePadding: { top: 80, right: 60, bottom: 160, left: 60 }, animated: true });
    }
  }, [pinned.length, gateways.length, me, mapReady]);

  // One row per thing on the map. Several nodes heard from the same spot share one coordinate,
  // so tapping a marker picks whichever is on top — the list is how you reach the others.
  type Row = { key: string; title: string; sub: string; color: string; lat: number; lon: number };
  const rows: Row[] = useMemo(() => {
    const out: Row[] = [];
    for (const d of gateways) {
      const connected = links[d.id]?.state === 'connected';
      out.push({
        key: `gw-${d.id}`, title: `${d.name}${d.selfNodeId ? ` · ${d.selfNodeId}` : ''}`,
        sub: connected ? '게이트웨이 · 연결 중' : `게이트웨이 · 마지막 접속 ${ago(d.lastPos!.at, now)}`,
        color: connected ? '#8e44ad' : '#e67e22', lat: d.lastPos!.lat, lon: d.lastPos!.lon,
      });
    }
    const covered = new Set(gateways.filter((d) => d.selfNodeId).map((d) => d.selfNodeId!));
    for (const n of [...pinned].sort((a, b) => b.lastSeen - a.lastSeen)) {
      if (covered.has(n.id)) continue;
      const d = describeNode(n);
      const hot = d.tags.some((x) => x.hot);
      out.push({
        key: n.id, title: `${nodeTitle(n)} · ${n.id}`,
        sub: `${ago(n.lastSeen, now)} · ${n.lastType}${n.online ? '' : ' · 끊김'}${d.tags.length ? ' · ' + d.tags.map((x) => x.text).join(' ') : ''}`,
        color: !n.online ? '#888' : hot ? '#c0392b' : n.locSource === 'beacon' || n.locSource === 'pos' ? '#2980b9' : '#27ae60', lat: n.lat!, lon: n.lon!,
      });
    }
    return out;
  }, [gateways, pinned, links, now]);

  // Footprint of the selected node: every spot the phone heard it from (direct = filled, relayed = hollow),
  // its first/last spot, and the farthest reach as a circle around the node's own position when known
  // (router !RB beacon) or around the node's pin otherwise.
  const selNode = selected && nodes[selected] ? nodes[selected] : null;
  const selSamples = selNode ? footprints[selNode.id] ?? [] : [];
  const selOrigin = useMemo(() => {
    if (!selNode) return null;
    if (selNode.infoType === 'RB' && selNode.info) {
      const rb = parseRB(selNode.info);
      if (rb.lat !== null && rb.lon !== null) return { lat: rb.lat, lon: rb.lon, kind: '라우터 좌표' };
    }
    if (selNode.lat !== null && selNode.lon !== null) return { lat: selNode.lat, lon: selNode.lon, kind: '노드 핀' };
    return null;
  }, [selNode]);
  const selStats = useMemo(() => footStats(selSamples, selOrigin), [selSamples, selOrigin]);

  const exportCsv = async (only?: string) => {
    const csv = footprintsCsv(only);
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    await shareTextFile(`vmesh-coverage-${only ?? 'all'}-${stamp}.csv`, csv);
  };

  const focus = (r: Row) => {
    setSelected(r.key);
    mapRef.current?.animateToRegion({ latitude: r.lat, longitude: r.lon, latitudeDelta: 0.004, longitudeDelta: 0.004 }, 400);
    setTimeout(() => markerRefs.current[r.key]?.showCallout(), 450);
  };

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
        {selNode && selOrigin && selStats.farthestM > 30 ? (
          <Circle center={{ latitude: selOrigin.lat, longitude: selOrigin.lon }} radius={selStats.farthestM}
            strokeColor="rgba(41,128,185,0.8)" fillColor="rgba(41,128,185,0.08)" strokeWidth={1.5} zIndex={0} />
        ) : null}
        {selSamples.map((f, i) => {
          const isFirst = i === 0;
          const isLast = i === selSamples.length - 1 && selSamples.length > 1;
          const direct = f.hops === 0;
          return (
            <Marker key={`fp-${selNode!.id}-${f.at}`} coordinate={{ latitude: f.lat, longitude: f.lon }}
              anchor={{ x: 0.5, y: 0.5 }} tracksViewChanges={false} zIndex={5}
              title={`${nodeTitle(selNode!)} · ${selNode!.id}${isFirst ? ' · 처음 들린 곳' : isLast ? ' · 마지막으로 들린 곳' : ''}`}
              description={`${new Date(f.at).toLocaleString('ko-KR')}${f.lastAt && f.lastAt !== f.at ? ` ~ ${new Date(f.lastAt).toLocaleTimeString('ko-KR')}` : ''} · ${f.hops === 0 ? '직접' : f.hops > 0 ? `${f.hops}홉 경유` : '홉 미상'} · ${f.n ?? 1}프레임 · ${f.type}`}>
              <View style={[s.fp, isFirst || isLast ? s.fpBig : null,
                { backgroundColor: direct ? 'rgba(41,128,185,0.75)' : 'rgba(41,128,185,0.15)', borderColor: 'rgba(41,128,185,0.95)' }]}>
                {isFirst ? <Text style={s.fpGlyph}>▲</Text> : isLast ? <Text style={s.fpGlyph}>■</Text> : null}
              </View>
            </Marker>
          );
        })}
        {gateways.map((d) => {
          const connected = links[d.id]?.state === 'connected';
          const kind = d.kind === 'tdeck' ? 'T-Deck 게이트웨이' : links[d.id]?.vehicle?.hello?.kind === 'air' ? '공기질/CS 노드' : links[d.id]?.vehicle?.hello?.kind === 'anchor' ? 'CS 앵커' : d.kind === 'vehicle' ? '차량 페이저' : '장치';
          return (
            <Marker key={`gw-${d.id}`} ref={(r) => { markerRefs.current[`gw-${d.id}`] = r; }}
              coordinate={{ latitude: d.lastPos!.lat, longitude: d.lastPos!.lon }}
              pinColor={connected ? 'purple' : 'orange'} zIndex={selected === `gw-${d.id}` ? 100 : 10}
              onPress={() => setSelected(`gw-${d.id}`)}
              title={`${d.name}${d.selfNodeId ? ` · ${d.selfNodeId}` : ''}`}
              description={connected ? `${kind} · 연결 중 (폰과 같은 위치)` : `${kind} · 마지막 접속 ${ago(d.lastPos!.at, now)}`}>
              <Callout tooltip={false}>
                <View style={{ maxWidth: 240, padding: 4 }}>
                  <Text style={{ fontWeight: '700' }}>{d.name}{d.selfNodeId ? ` · ${d.selfNodeId}` : ''}</Text>
                  <Text style={{ fontSize: 12 }}>{kind}</Text>
                  <Text style={{ fontSize: 12, color: '#666' }}>
                    {connected ? 'BLE 연결 중 · 폰을 따라 1분마다 갱신' : `BLE 마지막 접속 ${ago(d.lastPos!.at, now)}`}
                    {'\n'}{d.kind === 'vehicle' && !connected ? '= 차를 세워 둔 곳' : 'BLE 범위 ≈ 10 m, 노드는 여기 있습니다'}
                  </Text>
                </View>
              </Callout>
            </Marker>
          );
        })}
        {pinned.map((n) => {
          // the gateway's own node is drawn by the gateway marker above
          if (Object.values(devices).some((d) => d.selfNodeId === n.id && d.lastPos)) return null;
          const d = describeNode(n);
          const hot = d.tags.some((x) => x.hot);
          return (
            <Marker key={n.id} ref={(r) => { markerRefs.current[n.id] = r; }}
              coordinate={{ latitude: n.lat!, longitude: n.lon! }} zIndex={selected === n.id ? 100 : 1}
              onPress={() => setSelected(n.id)}
              pinColor={!n.online ? 'gray' : hot ? 'red' : n.locSource === 'beacon' || n.locSource === 'pos' ? 'blue' : 'green'}
              title={`${nodeTitle(n)} · ${n.id}`} description={`${ago(n.lastSeen, now)} · ${n.lastType}${n.online ? '' : ' · 끊김'}`}>
              <Callout tooltip={false}>
                <View style={{ maxWidth: 240, padding: 4 }}>
                  <Text style={{ fontWeight: '700' }}>{nodeTitle(n)} · {n.id}</Text>
                  <Text style={{ fontSize: 12 }}>{d.tags.map((x) => x.text).join(' · ')}{d.text ? `\n${d.text}` : ''}</Text>
                  <Text style={{ fontSize: 12, color: '#666' }}>
                    {ago(n.lastSeen, now)} · {n.lastType}{n.online ? '' : ' · 끊김'}{'\n'}
                    {n.locSource === 'beacon' ? '라우터 비콘 위치' : n.locSource === 'pos' ? '노드가 보고한 위치 (!POS)' : '발견 당시 폰 위치'}{n.locAt ? ` · ${ago(n.locAt, now)}` : ''}
                  </Text>
                </View>
              </Callout>
            </Marker>
          );
        })}
      </MapView>
      <View style={[s.panel, { backgroundColor: t.card, borderColor: t.line }]}>
        <Pressable onPress={() => setListOpen((v) => !v)} style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Text style={{ color: t.ink, fontWeight: '600', flex: 1 }}>
            게이트웨이 {gateways.length} · 노드 핀 {pinned.length}개{unpinned.length ? ` · 위치 없음 ${unpinned.length}` : ''}
          </Text>
          <Text style={{ color: t.accent, fontSize: 13, fontWeight: '600' }}>{listOpen ? '목록 접기 ▾' : '목록 펼치기 ▸'}</Text>
        </Pressable>
        {selNode ? (
          <View style={[s.sel, { borderColor: t.line, backgroundColor: t.bg }]}>
            <View style={{ flex: 1 }}>
              <Text style={{ color: t.ink, fontWeight: '600', fontSize: 13 }} numberOfLines={1}>
                {nodeTitle(selNode)} · {selNode.id} 수신 발자국
              </Text>
              <Text style={{ color: t.sub, fontSize: 11 }} numberOfLines={2}>
                {selStats.count === 0 ? '아직 이 노드를 들은 위치 기록이 없습니다'
                  : `${selStats.count}곳 (직접 ${selStats.direct}) · 최대 ${fmtDist(selStats.farthestM)}${selOrigin ? ` (${selOrigin.kind} 기준)` : ''} · ${new Date(selStats.first!.at).toLocaleDateString('ko-KR')} ~ ${new Date(selStats.last!.lastAt ?? selStats.last!.at).toLocaleDateString('ko-KR')}`}
              </Text>
            </View>
            <Btn label="CSV" ghost small onPress={() => void exportCsv(selNode.id)} disabled={selStats.count === 0} />
            <Btn label="✕" ghost small onPress={() => setSelected(null)} />
          </View>
        ) : null}
        {listOpen ? (
          <ScrollView style={{ maxHeight: 190, marginTop: 6 }} keyboardShouldPersistTaps="handled">
            {rows.length === 0 ? <Text style={{ color: t.sub, fontSize: 12, paddingVertical: 8 }}>아직 지도에 올릴 것이 없습니다.</Text> : null}
            {rows.map((r) => (
              <Pressable key={r.key} onPress={() => focus(r)}
                style={[s.row, { borderTopColor: t.line, backgroundColor: selected === r.key ? (t.dark ? '#2a2d29' : '#f3f1ec') : 'transparent' }]}>
                <View style={[s.dot, { backgroundColor: r.color }]} />
                <View style={{ flex: 1 }}>
                  <Text style={{ color: t.ink, fontWeight: '600', fontSize: 13 }} numberOfLines={1}>{r.title}</Text>
                  <Text style={{ color: t.sub, fontSize: 11 }} numberOfLines={1}>{r.sub}</Text>
                </View>
                <Text style={{ color: t.sub, fontSize: 12 }}>›</Text>
              </Pressable>
            ))}
          </ScrollView>
        ) : (
          <Text style={{ color: t.sub, fontSize: 11, marginTop: 2 }}>보라 연결 중 게이트웨이 · 주황 마지막 접속 · 초록 수신 지점 · 파랑 노드가 보고한 좌표(!RB/!POS) · 회색 끊김</Text>
        )}
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
          {unpinned.length ? <Btn label="위치 없는 노드를 현재 위치에 핀" ghost small onPress={pinHere} /> : null}
          <Btn label="전체 커버리지 CSV" ghost small onPress={() => void exportCsv()} disabled={Object.keys(footprints).length === 0} />
        </View>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  panel: { position: 'absolute', left: 12, right: 12, bottom: 12, borderRadius: 12, borderWidth: 1, padding: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 7, paddingHorizontal: 4, borderTopWidth: StyleSheet.hairlineWidth, borderRadius: 8 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  sel: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 8, padding: 8, borderRadius: 10, borderWidth: 1 },
  fp: { width: 14, height: 14, borderRadius: 7, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  fpBig: { width: 20, height: 20, borderRadius: 10 },
  fpGlyph: { fontSize: 9, color: '#fff', fontWeight: '700' },
});
