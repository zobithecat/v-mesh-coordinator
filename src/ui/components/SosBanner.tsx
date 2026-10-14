// Emergency state, shown on every main screen (BLE_LINK §4 v1.5/1.6): which links are on the
// SOS profile and for how long, which !SOS calls are live, and the two controls that end them.
import React from 'react';
import { Alert, Pressable, Text, View } from 'react-native';
import { useStore } from '../../store/useStore';
import { useTheme, dur, hhmm } from '../theme';
import { connections } from '../../ble/connection';
import { Btn } from './Base';

const SOS_LIVE_MS = 30 * 60_000;

export function SosBanner() {
  const t = useTheme();
  const links = useStore((s) => s.links);
  const devices = useStore((s) => s.devices);
  const calls = useStore((s) => s.sosCalls);
  const clearSos = useStore((s) => s.clearSos);
  const now = Date.now();
  const onSos = Object.values(links).filter((l) => l.state === 'connected' && l.vehicle?.status?.profile === 'sos');
  const live = calls.filter((c) => !c.cleared && now - c.lastAt < SOS_LIVE_MS);
  if (onSos.length === 0 && live.length === 0) return null;
  const endProfile = (deviceId: string, name: string) =>
    Alert.alert('정상 프로파일 복귀', `${name}이(가) !EM normal을 방송해 들리는 모든 노드를 정상 프로파일로 되돌립니다.`, [
      { text: '취소', style: 'cancel' }, { text: '복귀', onPress: () => void connections.link(deviceId)?.command('EM normal') },
    ]);
  return (
    <View style={{ borderWidth: 1, borderColor: t.bad, borderRadius: 12, padding: 11, marginBottom: 12, backgroundColor: t.card }}>
      {onSos.map((l) => {
        const s = l.vehicle!.status!;
        const name = devices[l.deviceId]?.name ?? l.name;
        return (
          <View key={l.deviceId} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 }}>
            <View style={{ flex: 1 }}>
              <Text style={{ color: t.bad, fontWeight: '700' }}>🆘 SOS 프로파일 · {name}</Text>
              <Text style={{ color: t.sub, fontSize: 12 }}>
                SF12 · 최대 출력 · 채팅 없음{s.profile_left_s != null ? ` · ${dur(s.profile_left_s)} 남음` : ''}{s.sos ? ` · 내 호출 ${s.sos} 송신 중` : ''}
              </Text>
            </View>
            {s.sos ? <Btn label="호출 끝" small danger onPress={() => void connections.link(l.deviceId)?.command('SOS off')} /> : null}
            <Btn label="정상 복귀" small ghost onPress={() => endProfile(l.deviceId, name)} />
          </View>
        );
      })}
      {live.map((c) => (
        <Pressable key={`${c.from}-${c.alarm}`} onPress={() => Alert.alert('구조 요청 지우기', `${c.from}의 호출 ${c.alarm}을 목록에서 내립니다 (다시 들리면 다시 뜹니다).`, [
          { text: '취소', style: 'cancel' }, { text: '지우기', onPress: () => clearSos(c.from, c.alarm) },
        ])} style={{ paddingVertical: 4 }}>
          <Text style={{ color: t.bad, fontWeight: '600' }}>🆘 {c.from} · {c.text || '(내용 없음)'}</Text>
          <Text style={{ color: t.sub, fontSize: 12 }}>
            {c.lat !== null && c.lon !== null ? `${c.lat.toFixed(5)}, ${c.lon.toFixed(5)} · ` : '위치 없음 · '}
            {c.batt !== null ? `배터리 ${c.batt}% · ` : ''}{c.copies}회 수신 · 마지막 {hhmm(c.lastAt)} · {c.hops === 0 ? '직접' : c.hops > 0 ? `${c.hops}홉` : '홉 미상'}{c.rssi !== null ? ` · ${c.rssi} dBm` : ''}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}
