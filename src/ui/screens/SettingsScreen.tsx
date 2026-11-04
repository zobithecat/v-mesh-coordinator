import React from 'react';
import { ScrollView, Switch, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useStore } from '../../store/useStore';
import { Btn, Card } from '../components/Base';
import { useTheme } from '../theme';
import { Settings } from '../../store/types';
import { runBackgroundSelfTest } from '../../services/notifications';
import { footprintsCsv } from '../../services/footprint';
import { shareTextFile } from '../../services/exportFile';
import { Alert, Pressable } from 'react-native';
import { proximity, BEEP_FASTEST_MS, BEEP_SLOWEST_MS } from '../../services/proximity';
import { TextInput } from 'react-native';

/** Edge router (edged) address — the Pi on the tailnet that computes room positions. */
function EdgedCard() {
  const t = useTheme();
  const nav = useNavigation<any>();
  const url = useStore((st) => st.settings.edgedUrl);
  const set = useStore((st) => st.setSettings);
  const [v, setV] = React.useState(url);
  React.useEffect(() => setV(url), [url]);
  return (
    <Card title="엣지 라우터 (방 측위)">
      <Text style={{ color: t.sub, fontSize: 12, lineHeight: 18, marginBottom: 8 }}>
        Pi의 edged 주소. tailnet 전용이라 폰에 Tailscale이 켜져 있어야 닿습니다. 앵커 보정은 태그 모드 노드의 상태 카드, 또는 아래 버튼에서.
      </Text>
      <TextInput value={v} onChangeText={setV} onBlur={() => set({ edgedUrl: v.trim() })} autoCapitalize="none" autoCorrect={false} keyboardType="url" placeholder="https://…ts.net" placeholderTextColor={t.sub}
        style={{ borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9, fontSize: 14, color: t.ink, backgroundColor: t.bg, borderColor: t.line, fontFamily: t.mono }} />
      <Btn label="앵커 보정 열기" ghost style={{ marginTop: 8 }} onPress={() => { set({ edgedUrl: v.trim() }); nav.navigate('AnchorCalib'); }} />
    </Card>
  );
}

function Stepper({ label, value, onChange, min, max, unit = 'dBm' }: { label: string; value: number; onChange: (v: number) => void; min: number; max: number; unit?: string }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6 }}>
      <Text style={{ color: t.ink, flex: 1 }}>{label}</Text>
      <Btn label="−5" ghost small onPress={() => onChange(Math.max(min, value - 5))} />
      <Btn label="−1" ghost small onPress={() => onChange(Math.max(min, value - 1))} />
      <Text style={{ color: t.ink, fontVariant: ['tabular-nums'], minWidth: 74, textAlign: 'center', fontWeight: '600' }}>{value} {unit}</Text>
      <Btn label="+1" ghost small onPress={() => onChange(Math.min(max, value + 1))} />
      <Btn label="+5" ghost small onPress={() => onChange(Math.min(max, value + 5))} />
    </View>
  );
}

/** Geiger beeper settings: node, far/near thresholds, a test beep. */
function BeepCard() {
  const t = useTheme();
  const s = useStore((st) => st.settings);
  const set = useStore((st) => st.setSettings);
  const nodes = useStore((st) => st.nodes);
  const g = s.gwBeep;
  const put = (p: Partial<typeof g>) => { set({ gwBeep: { ...g, ...p } }); proximity.reset(); };
  const list = Object.values(nodes).sort((a, b) => (a.online === b.online ? b.lastSeen - a.lastSeen : a.online ? -1 : 1));
  const cur = proximity.current();
  return (
    <Card title="근접 비프 (가이거)">
      <Text style={{ color: t.sub, fontSize: 12, lineHeight: 18 }}>
        고른 노드의 직접 프레임 RSSI가 셀수록 비프가 빨라집니다 ({BEEP_SLOWEST_MS} ms → {BEEP_FASTEST_MS} ms). RSSI는 마스크 노드/페이저 경로에서만 옵니다 (T-Deck 게이트웨이는 봉투만 전달). 20 s 넘게 프레임이 없으면 조용해집니다. 앱이 화면에 떠 있을 때만 울립니다.
      </Text>
      <Row label="켜기" value={g.enabled} onChange={(v) => put({ enabled: v })} />
      <Text style={{ color: t.sub, fontSize: 12, marginTop: 8, marginBottom: 6 }}>대상 노드{g.nodeId ? ` · ${g.nodeId}` : ' (선택 안 됨)'}</Text>
      {list.length === 0 ? <Text style={{ color: t.sub, fontSize: 12 }}>아직 들린 노드가 없습니다</Text> : (
        <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
          {list.map((n) => (
            <Pressable key={n.id} onPress={() => put({ nodeId: g.nodeId === n.id ? null : n.id })}
              style={{ borderWidth: 1, borderRadius: 99, paddingHorizontal: 10, paddingVertical: 5, borderColor: g.nodeId === n.id ? t.accent : t.line, backgroundColor: t.card }}>
              <Text style={{ fontSize: 12, color: g.nodeId === n.id ? t.accent : n.online ? t.ink : t.sub }}>{n.name ? `${n.name} (${n.id})` : n.id}{n.rssi !== null ? ` ${n.rssi}` : ''}</Text>
            </Pressable>
          ))}
        </View>
      )}
      <Stepper label="비프 시작 (먼 쪽)" value={g.farDbm} min={-130} max={g.nearDbm - 1} onChange={(v) => put({ farDbm: v })} />
      <Stepper label="가장 빠름 (가까운 쪽)" value={g.nearDbm} min={g.farDbm + 1} max={0} onChange={(v) => put({ nearDbm: v })} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 6 }}>
        <Text style={{ color: cur.audio === 'off' ? t.bad : t.sub, fontSize: 12, flex: 1 }}>{cur.fresh && cur.rssi !== null ? `지금 ${cur.rssi} dBm · ${cur.periodMs === null ? '범위 밖 (조용)' : `${cur.periodMs} ms 간격`}` : '최근 프레임 없음'}{cur.audio === 'off' ? ' · 오디오 불가 → 1 s 진동' : ''}</Text>
        <Btn label="비프 테스트" ghost small onPress={() => void proximity.test()} />
      </View>
    </Card>
  );
}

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
  const footprints = useStore((st) => st.footprints);
  const clearFootprints = useStore((st) => st.clearFootprints);
  const fpNodes = Object.keys(footprints).length;
  const fpCount = Object.values(footprints).reduce((n, l) => n + l.length, 0);
  const toggle = (k: keyof Settings) => (v: boolean) => set({ [k]: v } as Partial<Settings>);
  return (
    <ScrollView style={{ flex: 1, backgroundColor: t.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 32 }}>
      <Card title="장치">
        <Btn label="장치 관리 / 검색" onPress={() => nav.navigate('Devices')} />
        <Btn label="콘솔 (메시 원문)" ghost style={{ marginTop: 8 }} onPress={() => nav.navigate('Console')} />
        <Btn label="CS 거리 보정 (두 노드 고르기)" ghost style={{ marginTop: 8 }} onPress={() => nav.navigate('CsCal')} />
        <Btn label="링크 점검 (PING ↔ PONG, 양방향 마진)" ghost style={{ marginTop: 8 }} onPress={() => nav.navigate('LinkCheck')} />
      </Card>
      <Card title="푸시 알림">
        <Row label="새 LoRa 노드 발견" hint="처음 들리는 routing id마다 1회" value={s.notifyNewNode} onChange={toggle('notifyNewNode')} />
        <Row label="노드 연결 끊김 / 복귀" hint={`${s.lostAfterMin}분간 heartbeat 없음`} value={s.notifyNodeLost} onChange={toggle('notifyNodeLost')} />
        <Row label="재난경보 (!AL)" hint="훈련(T)은 조용히, 실제는 time-sensitive" value={s.notifyAlert} onChange={toggle('notifyAlert')} />
        <Row label="채팅 메시지" value={s.notifyChat} onChange={toggle('notifyChat')} />
        <Row label="BLE 연결 / 끊김" value={s.notifyLink} onChange={toggle('notifyLink')} />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, borderTopWidth: 1, borderTopColor: t.line }}>
          <Text style={{ color: t.ink, flex: 1 }}>끊김 판정 시간</Text>
          {[2, 3, 5, 10].map((m) => (
            <Btn key={m} label={`${m}분`} small ghost={s.lostAfterMin !== m} onPress={() => set({ lostAfterMin: m })} />
          ))}
        </View>
      </Card>
      <Card title="필드 실험">
        <Row label="필드 모드" hint="채팅 탭 숨김 · !AL 배너 끔 · 데드맨(연결·노드 무음) 알림 끔. 런 중엔 모드와 무관하게 노드 끊김 알림이 로그로만 남습니다" value={s.fieldMode} onChange={toggle('fieldMode')} />
        <Text style={{ color: t.sub, fontSize: 12, marginTop: 8 }}>런(PDR·거리·자가회복 측정)은 실험 탭에서 시작합니다.</Text>
      </Card>
      <BeepCard />
      <EdgedCard />
      <Card title="백그라운드 진단">
        <Text style={{ color: t.sub, fontSize: 12, lineHeight: 18, marginBottom: 8 }}>
          누르고 바로 홈으로 나가세요. 15초 뒤 ① (JS 타이머), 25초 뒤 ② (OS 예약)이 옵니다. iOS는 BLE 데이터가 올 때만 앱을 깨우므로, 장치가 조용하면 ①은 안 오는 것이 정상입니다. 그래서 연결 끊김·노드 무음 알림은 OS에 미리 예약해 두는 방식(데드맨)으로 보냅니다. 둘 다 안 오면 알림 권한 문제입니다.
        </Text>
        <Btn label="백그라운드 알림 테스트" onPress={() => void runBackgroundSelfTest()} />
      </Card>
      <Card title="지도">
        <Row label="새 노드를 현재 위치에 핀" hint="발견 순간의 폰 위치. 라우터 비콘 좌표가 있으면 그걸 우선" value={s.pinNewNodes} onChange={toggle('pinNewNodes')} />
        <Row label="내 위치를 노드에 공유 (!POS)" hint="연결된 노드에 1분마다 폰 위치를 넘기고, 노드가 메시에 !POS로 방송합니다. 암호화 없는 채널이라 기본은 꺼짐. 🆘 프리셋은 이 설정과 무관하게 1회 보냅니다" value={s.sharePosition} onChange={toggle('sharePosition')} />
      </Card>
      <Card title="수신 발자국 (커버리지)">
        <Text style={{ color: t.sub, fontSize: 12, lineHeight: 18, marginBottom: 8 }}>
          노드의 프레임을 받을 때마다 폰 위치를 기록합니다 (50 m 이상 이동했거나 5분이 지났을 때만, 노드당 최대 600곳). 릴레이 경유 프레임도 포함하며 홉 수를 함께 적습니다. 지도에서 노드를 선택하면 표시됩니다.{'\n'}
          현재 {fpNodes}개 노드 · {fpCount}곳.
        </Text>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Btn label="전체 CSV 내보내기" small onPress={() => void shareTextFile(`vmesh-coverage-all-${new Date().toISOString().slice(0, 10)}.csv`, footprintsCsv())} disabled={fpCount === 0} />
          <Btn label="모두 지우기" ghost small danger disabled={fpCount === 0} onPress={() => Alert.alert('발자국 지우기', `${fpNodes}개 노드의 위치 기록 ${fpCount}곳을 모두 지웁니다. 먼저 CSV로 내보내 두세요.`, [
            { text: '취소', style: 'cancel' }, { text: '지우기', style: 'destructive', onPress: () => clearFootprints() },
          ])} />
        </View>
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
