import React, { useEffect, useState } from 'react';
import { Alert, ScrollView, Switch, Text, View } from 'react-native';
import { useStore } from '../../store/useStore';
import { Banner, Btn, Card, Dot, Empty } from '../components/Base';
import { useTheme } from '../theme';
import { connections } from '../../ble/connection';
import { DeviceKind } from '../../store/types';

interface Found { id: string; name: string; kind: DeviceKind; rssi: number | null }
const kindLabel = (k: DeviceKind) => (k === 'tdeck' ? 'T-Deck 게이트웨이' : k === 'vehicle' ? 'Profile B 노드 (마스크 노드 / 차량 페이저)' : '알 수 없음');

export default function DevicesScreen() {
  const t = useTheme();
  const devices = useStore((s) => s.devices);
  const links = useStore((s) => s.links);
  const setAuto = useStore((s) => s.setDeviceAuto);
  const [found, setFound] = useState<Record<string, Found>>({});
  const [scanning, setScanning] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!scanning) return;
    setFound({});
    const stop = connections.scan((d) => setFound((f) => ({ ...f, [d.id]: d })), (e) => { setErr(e); setScanning(false); });
    const timer = setTimeout(() => { stop(); setScanning(false); }, 15000);
    return () => { clearTimeout(timer); stop(); };
  }, [scanning]);

  const known = Object.values(devices);
  const fresh = Object.values(found).filter((d) => !devices[d.id]);
  return (
    <ScrollView style={{ flex: 1, backgroundColor: t.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 32 }}>
      <Card title="등록된 장치">
        {known.length === 0 ? <Empty text="등록된 장치가 없습니다. 아래에서 검색해 추가하세요." /> : null}
        {known.map((d) => {
          const l = links[d.id];
          const on = l?.state === 'connected';
          return (
            <View key={d.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, borderTopWidth: 1, borderTopColor: t.line }}>
              <Dot on={on} />
              <View style={{ flex: 1 }}>
                <Text style={{ color: t.ink, fontWeight: '600' }}>{d.name}</Text>
                <Text style={{ color: t.sub, fontSize: 12 }}>
                  {l?.vehicle?.hello?.kind === 'air' || l?.vehicle?.hello?.kind === 'anchor' ? `마스크 노드${l?.vehicle?.hello?.board ? ` (${l.vehicle.hello.board})` : ''}` : kindLabel(d.kind)} · {on ? '연결됨' : l?.state === 'reconnecting' || l?.state === 'connecting' ? '연결 시도 중' : '끊김'}
                  {d.lastConnectedAt ? ` · 마지막 ${new Date(d.lastConnectedAt).toLocaleString('ko-KR')}` : ''}
                </Text>
                <Text style={{ color: t.sub, fontSize: 10, fontFamily: t.mono }}>{d.id}</Text>
              </View>
              <View style={{ alignItems: 'center' }}>
                <Text style={{ color: t.sub, fontSize: 10 }}>자동연결</Text>
                <Switch value={d.autoConnect} onValueChange={(v) => { setAuto(d.id, v); if (v) connections.want(d.id); else void connections.forget(d.id, false); }} />
              </View>
              <Btn label="삭제" ghost small danger onPress={() => Alert.alert('장치 삭제', `${d.name}을(를) 목록에서 지우고 연결을 끊습니다.`, [
                { text: '취소', style: 'cancel' }, { text: '삭제', style: 'destructive', onPress: () => void connections.forget(d.id, true) },
              ])} />
            </View>
          );
        })}
      </Card>
      <Card title="새 장치 검색">
        <Btn label={scanning ? '검색 중… (15초)' : 'BLE 검색'} onPress={() => setScanning(true)} disabled={scanning} />
        {err ? <Text style={{ color: t.bad, marginTop: 8 }}>{err}</Text> : null}
        {fresh.length === 0 && !scanning ? <Empty text={'T-Deck은 설정에서 "폰 게이트웨이(BLE)"를 켜고 재부팅해야 광고합니다.\n차량 페이저는 슬립 중이면 3분 창마다 15초만 광고합니다.'} /> : null}
        {fresh.map((d) => (
          <View key={d.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, borderTopWidth: 1, borderTopColor: t.line }}>
            <View style={{ flex: 1 }}>
              <Text style={{ color: t.ink, fontWeight: '600' }}>{d.name}</Text>
              <Text style={{ color: t.sub, fontSize: 12 }}>{kindLabel(d.kind)}{d.rssi !== null ? ` · ${d.rssi} dBm` : ''}</Text>
            </View>
            <Btn label="추가·연결" small onPress={() => { connections.connectNew(d); setScanning(false); }} />
          </View>
        ))}
      </Card>
      <Banner kind="info" text="T-Deck은 첫 연결 때 화면에 6자리 패스키를 띄웁니다. 폰의 페어링 창에 입력하면 본딩되고, 이후엔 자동으로 재연결됩니다. 차량 페이저는 기본적으로 열려 있고(패스키 0), 펌웨어 VEH_BLE_PASSKEY를 주면 쓰기에 본딩을 요구합니다." />
    </ScrollView>
  );
}
