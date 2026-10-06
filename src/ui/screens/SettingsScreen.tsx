import React from 'react';
import { ScrollView, Switch, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useStore } from '../../store/useStore';
import { Btn, Card } from '../components/Base';
import { useTheme } from '../theme';
import { Settings } from '../../store/types';
import { runBackgroundSelfTest } from '../../services/notifications';

function Row({ label, hint, value, onChange }: { label: string; hint?: string; value: boolean; onChange: (v: boolean) => void }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, borderTopWidth: 1, borderTopColor: t.line }}>
      <View style={{ flex: 1 }}>
        <Text style={{ color: t.ink }}>{label}</Text>
        {hint ? <Text style={{ color: t.sub, fontSize: 12 }}>{hint}</Text> : null}
      </View>
      <Switch value={value} onValueChange={onChange} />
    </View>
  );
}

export default function SettingsScreen() {
  const t = useTheme();
  const nav = useNavigation<any>();
  const s = useStore((st) => st.settings);
  const set = useStore((st) => st.setSettings);
  const alerts = useStore((st) => st.alerts);
  const toggle = (k: keyof Settings) => (v: boolean) => set({ [k]: v } as Partial<Settings>);
  return (
    <ScrollView style={{ flex: 1, backgroundColor: t.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 32 }}>
      <Card title="장치">
        <Btn label="장치 관리 / 검색" onPress={() => nav.navigate('Devices')} />
        <Btn label="콘솔 (메시 원문)" ghost style={{ marginTop: 8 }} onPress={() => nav.navigate('Console')} />
      </Card>
      <Card title="푸시 알림">
        <Row label="새 LoRa 노드 발견" hint="처음 들리는 routing id마다 1회" value={s.notifyNewNode} onChange={toggle('notifyNewNode')} />
        <Row label="노드 연결 끊김 / 복귀" hint={`${s.lostAfterMin}분간 heartbeat 없음`} value={s.notifyNodeLost} onChange={toggle('notifyNodeLost')} />
        <Row label="재난경보 (!AL)" hint="훈련(T)은 조용히, 실제는 time-sensitive" value={s.notifyAlert} onChange={toggle('notifyAlert')} />
        <Row label="채팅 메시지" value={s.notifyChat} onChange={toggle('notifyChat')} />
        <Row label="BLE 연결 / 끊김" value={s.notifyLink} onChange={toggle('notifyLink')} />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, borderTopWidth: 1, borderTopColor: t.line }}>
          <Text style={{ color: t.ink, flex: 1 }}>끊김 판정 시간</Text>
          {[2, 5, 10].map((m) => (
            <Btn key={m} label={`${m}분`} small ghost={s.lostAfterMin !== m} onPress={() => set({ lostAfterMin: m })} />
          ))}
        </View>
      </Card>
      <Card title="백그라운드 진단">
        <Text style={{ color: t.sub, fontSize: 12, lineHeight: 18, marginBottom: 8 }}>
          누르고 바로 홈으로 나가세요. 15초 뒤 ① (JS 타이머), 25초 뒤 ② (OS 예약)이 옵니다. iOS는 BLE 데이터가 올 때만 앱을 깨우므로, 장치가 조용하면 ①은 안 오는 것이 정상입니다. 그래서 연결 끊김·노드 무음 알림은 OS에 미리 예약해 두는 방식(데드맨)으로 보냅니다. 둘 다 안 오면 알림 권한 문제입니다.
        </Text>
        <Btn label="백그라운드 알림 테스트" onPress={() => void runBackgroundSelfTest()} />
      </Card>
      <Card title="지도">
        <Row label="새 노드를 현재 위치에 핀" hint="발견 순간의 폰 위치. 라우터 비콘 좌표가 있으면 그걸 우선" value={s.pinNewNodes} onChange={toggle('pinNewNodes')} />
      </Card>
      <Card title="정보">
        <Text style={{ color: t.sub, fontSize: 12, lineHeight: 18 }}>
          V-Mesh 0.1 — T-Deck 게이트웨이(GATT 7e4c…)와 차량 페이저(NUS JSON)를 한 앱에서. 프로토콜 PROTOCOL.md v1.23.{'\n'}
          백그라운드: iOS bluetooth-central 상태 복원, Android 포그라운드 서비스(connectedDevice).{'\n'}
          누적 경보 {alerts.length}건.
        </Text>
      </Card>
    </ScrollView>
  );
}
