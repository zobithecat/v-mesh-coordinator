import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useStore } from '../../store/useStore';
import { LinkInfo } from '../../store/types';
import { Banner, Btn, Card, Empty, KV } from '../components/Base';
import { dur, useTheme } from '../theme';
import { connections } from '../../ble/connection';

const WINDOW_MS = 120_000;

/** Pick two connected Profile B nodes and calibrate the pair against a known distance. */
export default function CsCalScreen() {
  const t = useTheme();
  const links = useStore((s) => s.links);
  const [a, setA] = useState<string | null>(null);
  const [b, setB] = useState<string | null>(null);
  const [trueM, setTrueM] = useState('1.00');
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(i); }, []);

  const candidates = useMemo(
    () => Object.values(links).filter((l) => l.state === 'connected' && l.vehicle?.hello?.cs && l.vehicle.hello.cs !== 'none'),
    [links],
  );
  const la = candidates.find((l) => l.deviceId === a) ?? null;
  const lb = candidates.find((l) => l.deviceId === b) ?? null;

  const side = (me: LinkInfo | null, other: LinkInfo | null) => {
    const h = me?.vehicle?.hello;
    const measures = h?.cs === 'initiator' || h?.cs === 'dual';
    const visits = (me?.vehicle?.csVisits ?? []).filter((c) => now - c.at < WINDOW_MS && c.peer === other?.vehicle?.hello?.id);
    const raws = visits.map((c) => c.raw ?? c.ifft).filter((x): x is number => x !== null);
    const cfg = me?.vehicle?.lastCfg as { cs_cal_cm?: number; samples?: number; at?: number } | null | undefined;
    const cal = me?.vehicle?.status?.cscal ?? h?.cs_cal_cm;
    const oldFw = !!h && h.cs_cal_cm === undefined;
    return { measures, visits, raws, cfg, cal, oldFw, ready: measures && raws.length >= 2 && !oldFw };
  };
  const sa = side(la, lb);
  const sb = side(lb, la);
  const label = (l: LinkInfo) => `${l.vehicle?.hello?.id ?? '?'} · ${l.vehicle?.hello?.name ?? l.name}`;

  const run = async () => {
    if (!la || !lb) return;
    const cmd = `CSCAL ${Number(trueM).toFixed(2)}`;
    setBusy(true);
    try {
      if (sa.ready) await connections.link(la.deviceId)?.command(cmd);
      if (sb.ready) await connections.link(lb.deviceId)?.command(cmd);
    } finally { setTimeout(() => setBusy(false), 1000); }
  };

  const Picker = ({ value, onPick, exclude, title }: { value: string | null; onPick: (id: string) => void; exclude: string | null; title: string }) => (
    <View style={{ marginBottom: 8 }}>
      <Text style={{ color: t.sub, fontSize: 12, marginBottom: 4 }}>{title}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {candidates.filter((l) => l.deviceId !== exclude).map((l) => (
          <Pressable key={l.deviceId} onPress={() => onPick(l.deviceId)}
            style={[s.chip, { borderColor: value === l.deviceId ? t.accent : t.line, backgroundColor: value === l.deviceId ? t.bg : 'transparent' }]}>
            <Text style={{ color: value === l.deviceId ? t.accent : t.ink, fontSize: 13, fontWeight: '600' }}>{label(l)}</Text>
            <Text style={{ color: t.sub, fontSize: 11 }}>{l.vehicle?.hello?.cs}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );

  const SideCard = ({ me, other, st }: { me: LinkInfo | null; other: LinkInfo | null; st: ReturnType<typeof side> }) => (
    <Card title={me ? `${me.vehicle?.hello?.id} → ${other?.vehicle?.hello?.id ?? '?'}` : '—'}>
      {!me ? <Empty text="노드를 고르세요" /> : (
        <>
          {st.oldFw ? <Text style={{ color: t.warn, fontSize: 12, marginBottom: 6 }}>이 노드 펌웨어는 CSCAL을 모릅니다 — 보정 PR을 플래시하세요.</Text> : null}
          <KV rows={[
            ['역할', `${me.vehicle?.hello?.cs}${st.measures ? '' : ' (측정 안 함 — reflector)'}`],
            ['현재 보정값', st.cal === undefined ? '—' : `${st.cal} cm`],
            ['최근 2분 방문', st.raws.length ? `${st.raws.length}회 · raw ${st.raws.map((x) => x.toFixed(2)).join(', ')} m` : (st.measures ? '아직 없음 — 기다리세요' : '—')],
            ['마지막 응답', st.cfg?.cs_cal_cm !== undefined && st.cfg.at && now - st.cfg.at < 300_000 ? `저장됨 ${st.cfg.cs_cal_cm} cm (${st.cfg.samples}회) · ${dur((now - st.cfg.at) / 1000)} 전` : '—', st.cfg?.cs_cal_cm !== undefined && st.cfg.at && now - st.cfg.at < 300_000 ? t.good : undefined],
          ]} />
        </>
      )}
    </Card>
  );

  return (
    <ScrollView style={{ flex: 1, backgroundColor: t.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 32 }}>
      {candidates.length < 2 ? (
        <Banner kind="info" text={`연결된 CS 노드가 ${candidates.length}개입니다. 보정하려는 두 노드(P10·P11, P50…)에 모두 연결하세요. 대시보드가 없는 빌드(mesh-test reflector 등)는 연결할 수 없습니다.`} />
      ) : null}
      <Card title="두 노드 고르기">
        <Picker title="노드 A" value={a} onPick={setA} exclude={b} />
        <Picker title="노드 B" value={b} onPick={setB} exclude={a} />
      </Card>
      {la && lb ? (
        <>
          <Banner kind="info" text={`${la.vehicle?.hello?.id}와 ${lb.vehicle?.hello?.id}를 정확히 ${Number(trueM) >= 0.1 ? Number(trueM).toFixed(2) : '?'} m 떨어뜨리고, 서로를 2회 이상 잴 때까지 기다리세요. 듀얼 노드는 양쪽이 각자 자기 오프셋을 저장합니다.`} />
          <SideCard me={la} other={lb} st={sa} />
          <SideCard me={lb} other={la} st={sb} />
          <Card>
            <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
              <Text style={{ color: t.sub, fontSize: 13 }}>실제 거리</Text>
              <TextInput value={trueM} onChangeText={setTrueM} keyboardType="decimal-pad" placeholder="1.00" placeholderTextColor={t.sub}
                style={[s.input, { color: t.ink, backgroundColor: t.bg, borderColor: t.line }]} />
              <Text style={{ color: t.sub, fontSize: 13 }}>m</Text>
              <View style={{ flex: 1 }} />
              <Btn label={busy ? '전송 중…' : sa.ready && sb.ready ? '확인 · 둘 다 보정' : sa.ready ? `확인 · ${la.vehicle?.hello?.id}만 보정` : sb.ready ? `확인 · ${lb.vehicle?.hello?.id}만 보정` : '방문 대기 중'}
                disabled={busy || !(sa.ready || sb.ready) || !(Number(trueM) >= 0.1)} onPress={() => void run()} />
            </View>
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
              <Btn label="둘 다 초기화" ghost small danger disabled={busy} onPress={() => { void connections.link(la.deviceId)?.command('CSCAL clear'); void connections.link(lb.deviceId)?.command('CSCAL clear'); }} />
            </View>
          </Card>
        </>
      ) : null}
    </ScrollView>
  );
}

const s = StyleSheet.create({
  chip: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 6 },
  input: { width: 90, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9, fontSize: 15, textAlign: 'center' },
});
