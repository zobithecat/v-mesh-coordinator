import React, { useEffect, useState } from 'react';
import { Alert, ScrollView, Text, View } from 'react-native';
import { useStore } from '../../store/useStore';
import { Banner, Btn, Card, Empty } from '../components/Base';
import { NodeRow } from '../components/NodeRow';
import { useTheme } from '../theme';
import { SosBanner } from '../components/SosBanner';

export default function NodesScreen() {
  const t = useTheme();
  const nodes = useStore((s) => s.nodes);
  const clearNodes = useStore((s) => s.clearNodes);
  const lostAfter = useStore((s) => s.settings.lostAfterMin);
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(i); }, []);
  const list = Object.values(nodes).sort((a, b) => (a.online === b.online ? b.lastSeen - a.lastSeen : a.online ? -1 : 1));
  const online = list.filter((n) => n.online).length;
  return (
    <ScrollView style={{ flex: 1, backgroundColor: t.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 32 }}>
      <SosBanner />
      <Card title={`주변 LoRa 노드${list.length ? ` · ${online}/${list.length} 온라인` : ''}`}>
        {list.length === 0
          ? <Empty text={'아직 들린 노드가 없습니다.\nHB는 60초마다 나오니 장치를 연결하고 잠시 기다려 보세요.'} />
          : list.map((n) => <NodeRow key={n.id} n={n} now={now} />)}
      </Card>
      <Banner kind="info" text={`${lostAfter}분간 프레임이 없는 노드는 "끊김"으로 표시되고 푸시 알림이 갑니다. relay(RAA/RBB)는 자기 이름으로 아무것도 송신하지 않으므로 여기 보이지 않는 것이 정상입니다.`} />
      {list.length ? (
        <View style={{ alignItems: 'center' }}>
          <Btn label="노드 목록 비우기" ghost small danger onPress={() => Alert.alert('노드 목록 비우기', '발견한 노드와 지도 핀을 모두 지웁니다.', [
            { text: '취소', style: 'cancel' }, { text: '지우기', style: 'destructive', onPress: clearNodes },
          ])} />
        </View>
      ) : null}
      <Text style={{ color: t.sub, fontSize: 11, textAlign: 'center', marginTop: 8 }}>RSSI/SNR은 차량 페이저 경로에서만 옵니다. T-Deck 게이트웨이는 봉투만 전달하고 신호값은 상태 라인에 요약됩니다.</Text>
    </ScrollView>
  );
}
