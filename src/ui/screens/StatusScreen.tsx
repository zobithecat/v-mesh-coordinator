import React, { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useStore, activeAlerts } from '../../store/useStore';
import { LinkInfo, TRK_WHY, TRK_WHY_HOT } from '../../store/types';
import { Accordion, Banner, Btn, Card, Dot, Empty, KV, Pill } from '../components/Base';
import { dur, fmt, useTheme } from '../theme';
import { connections } from '../../ble/connection';
import { battPct } from '../../protocol/l1';
import { isFanNode, isMaskLink } from '../kind';
import { SosBanner } from '../components/SosBanner';

function useNow(ms = 1000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return now;
}

/**
 * LoRa TX power — `PWR <dBm>` (BLE_LINK: proposed, not in any firmware yet). The node answers
 * a verb it does not know with `err`, which lands in vehicle.lastCmdErr; shown here for 8 s.
 */
/** §6 forward grid (BLE v1.5 GRID <r> <R>): this node's slot and the deployment's forwarder count. */
function ForwardGrid({ l }: { l: LinkInfo }) {
  const t = useTheme();
  const h = l.vehicle?.hello ?? null;
  const links = useStore((s) => s.links);
  const [r, setR] = useState(h?.slot != null ? String(h.slot) : '-');
  const [R, setRR] = useState(h?.fwd_n != null ? String(h.fwd_n) : '2');
  useEffect(() => { if (h?.slot !== undefined) setR(h.slot === null ? '-' : String(h.slot)); if (h?.fwd_n !== undefined) setRR(String(h.fwd_n)); }, [h?.slot, h?.fwd_n]);
  const proto = parseFloat(String(h?.proto ?? '0'));
  const taken = Object.values(links).filter((x) => x.deviceId !== l.deviceId && x.state === 'connected' && x.vehicle?.hello?.slot != null).map((x) => `${x.vehicle!.hello!.id}:${x.vehicle!.hello!.slot}`);
  const dup = r !== '-' && taken.some((x) => x.endsWith(`:${r}`));
  return (
    <>
      <Text style={[st.sub, { color: t.sub }]}>포워드 그리드 (GRID 슬롯 / 포워더 수)</Text>
      <KV rows={[
        ['이 노드', h?.slot === undefined ? (proto >= 1.26 ? '미설정' : '펌웨어가 GRID를 모름') : h.slot === null ? `포워더 아님 · R=${h.fwd_n ?? '?'}` : `슬롯 ${h.slot} / R=${h.fwd_n ?? '?'}`],
        ...(taken.length ? [['연결된 다른 노드의 슬롯', taken.join(', ')] as [string, string]] : []),
      ]} />
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', marginTop: 6 }}>
        <Text style={{ color: t.sub, fontSize: 13 }}>슬롯</Text>
        <TextInput value={r} onChangeText={setR} maxLength={1} placeholder="-" placeholderTextColor={t.sub}
          style={[st.input, { flex: 0, width: 56, color: dup ? t.bad : t.ink, backgroundColor: t.bg, borderColor: dup ? t.bad : t.line, textAlign: 'center' }]} />
        <Text style={{ color: t.sub, fontSize: 13 }}>R</Text>
        <TextInput value={R} onChangeText={setRR} maxLength={1} keyboardType="number-pad" placeholderTextColor={t.sub}
          style={[st.input, { flex: 0, width: 56, color: t.ink, backgroundColor: t.bg, borderColor: t.line, textAlign: 'center' }]} />
        <View style={{ flex: 1 }} />
        <Btn label="적용" ghost small disabled={dup || !(Number(R) >= 1 && Number(R) <= 4) || !(r === '-' || (Number(r) >= 0 && Number(r) < Number(R)))}
          onPress={() => void connections.link(l.deviceId)?.command(`GRID ${r === '-' ? '-' : Number(r)} ${Number(R)}`)} />
      </View>
      <Text style={{ color: dup ? t.bad : t.sub, fontSize: 11, marginTop: 4 }}>
        {dup ? '그 슬롯은 연결된 다른 노드가 쓰고 있습니다 — 두 릴레이가 한 슬롯이면 10-13의 충돌이 그대로 납니다.' : '릴레이마다 0…R−1 중 유일한 슬롯, 엔드포인트는 "-". R은 플릿의 포워더 수로 모든 노드가 같아야 합니다 (송신 간격·PING 하한이 여기서 나옵니다).'}
      </Text>
    </>
  );
}

function TxPower({ l, now }: { l: LinkInfo; now: number }) {
  const t = useTheme();
  const h = l.vehicle?.hello ?? null;
  const [dbm, setDbm] = useState(h?.dbm !== undefined ? String(h.dbm) : '14');
  const [sentAt, setSentAt] = useState(0);
  const err = l.vehicle?.lastCmdErr;
  const show = err && err.at > sentAt && now - err.at < 8000;
  return (
    <>
      <Text style={[st.sub, { color: t.sub }]}>LoRa TX 출력 (PWR)</Text>
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
        <TextInput value={dbm} onChangeText={setDbm} keyboardType="numbers-and-punctuation" placeholder="14" placeholderTextColor={t.sub}
          style={[st.input, { flex: 0, width: 80, color: t.ink, backgroundColor: t.bg, borderColor: t.line, textAlign: 'center' }]} />
        <Text style={{ color: t.sub, fontSize: 13 }}>dBm</Text>
        <View style={{ flex: 1 }} />
        <Btn label="적용" ghost small onPress={() => {
          const v = Math.round(Number(dbm));
          if (!Number.isFinite(v)) return;
          setSentAt(Date.now());
          void connections.link(l.deviceId)?.command(`PWR ${v}`);
        }} />
      </View>
      {show ? <Banner kind="alert" text={`노드가 PWR를 거부했습니다: ${err!.s} — 이 펌웨어는 아직 TX 출력 변경을 모릅니다 (빌드 시 ${h?.dbm ?? '?'} dBm 고정).`} /> : (
        <Text style={{ color: t.sub, fontSize: 11, marginTop: 4 }}>지금 펌웨어 값 {h?.dbm ?? '—'} dBm. 14 dBm 초과는 PROTOCOL §2 실험 프로파일.</Text>
      )}
    </>
  );
}

function TDeckCard({ l }: { l: LinkInfo }) {
  const t = useTheme();
  const st = l.tdeck;
  return (
    <>
    <Card title="T-Deck 게이트웨이">
      <KV rows={[
        ['마지막 RSSI / SNR', st ? `${st.rssi ?? '—'} dBm · ${fmt(st.snr)} dB` : '—'],
        ['홈 라우터', st?.home ?? '—'],
        ['TX 큐', st?.txq],
        ['수신 OK / 손상 / 노이즈', st ? `${st.ok ?? '—'} / ${st.bad ?? '—'} / ${st.noise ?? '—'}` : '—'],
        ['MTU', st?.mtu],
        ['음성 노트', l.noteCount ? `${l.noteCount}개 수신` : '—'],
      ]} />
    </Card>
    <Accordion title="설정 · 상세" subtitle={st?.raw}>
      {st ? <Text style={{ color: t.sub, fontSize: 11, marginTop: 8, fontFamily: t.mono }}>{st.raw}</Text> : null}
      <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
        <Btn label="시계 다시 전송" ghost small onPress={() => connections.link(l.deviceId)?.command('SYNC_CLOCK')} />
      </View>
    </Accordion>
    </>
  );
}

function VehicleCard({ l, now }: { l: LinkInfo; now: number }) {
  const t = useTheme();
  const v = l.vehicle;
  const s = v?.status ?? null;
  const h = v?.hello ?? null;
  const [name, setName] = useState(h?.name ?? '');
  useEffect(() => { if (h?.name !== undefined) setName(h.name); }, [h?.name]);
  const drift = s ? (now - s.at) / 1000 : 0;
  const pct = s?.vbat != null ? (s.bpct ?? battPct(s.vbat)) : null;
  return (
    <>
      {s?.hot ? <Banner kind="hot" text={`실내 ${fmt(s.temp)}°C — LiPo 과열 위험 (${h?.warn_c ?? 60}°C 이상). 배터리를 차에서 꺼내세요.`} /> : null}
      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 26, fontWeight: '700', color: t.ink }}>{s ? (s.parked ? '주차 중' : '주행 중') : '—'}</Text>
            <Text style={{ color: t.sub, fontSize: 13 }}>
              {!s ? '상태 수신 대기 중' : s.parked
                ? (s.awake == null ? 'LiPo 배터리로 동작 · 상태 비콘 송신 중'
                  : `LiPo 동작 · ${dur(Math.max(0, s.awake - drift))} 뒤 딥슬립 (연결 중엔 안 잠)`)
                : '차량 전원(USB 호스트) 감지됨 · 비콘 쉬는 중'}
            </Text>
          </View>
          <Pill text={s ? (s.parked ? 'P' : 'D') : '—'} color={s?.parked ? t.accent : undefined} />
        </View>
      </Card>
      <Card title={`실내 환경${s ? (s.sensor === 'none' ? ' · 센서 없음' : ' · ' + s.sensor) : ''}`}>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {[['온도 °C', fmt(s?.temp), !!s?.hot], ['습도 %', fmt(s?.hum, 0), false], ['기압 hPa', fmt(s?.hpa, 0), false]].map(([k, v, hot], i) => (
            <View key={i} style={[st.metric, { backgroundColor: t.bg }]}>
              <Text style={{ fontSize: 21, fontWeight: '700', color: hot ? t.bad : t.ink, fontVariant: ['tabular-nums'] }}>{v as string}</Text>
              <Text style={{ fontSize: 11, color: t.sub }}>{k as string}</Text>
            </View>
          ))}
        </View>
      </Card>
      <Card title="배터리 (LiPo)">
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
          <Text style={{ fontSize: 30, fontWeight: '700', color: t.ink, minWidth: 84 }}>{pct === null ? '—' : `${pct}%`}</Text>
          <View style={{ flex: 1 }}>
            <View style={{ height: 12, borderRadius: 6, backgroundColor: t.line, overflow: 'hidden', marginBottom: 5 }}>
              <View style={{ width: `${pct ?? 0}%`, height: '100%', backgroundColor: pct !== null && pct <= 15 ? t.bad : pct !== null && pct <= 35 ? t.warn : t.good }} />
            </View>
            <Text style={{ fontSize: 13, color: t.sub }}>
              {s?.vbat == null ? '측정 불가 — BAT+ 분압 배선 필요'
                : `${(s.vbat / 1000).toFixed(2)} V · ${s.parked ? (s.blow ? '배터리 부족' : '방전 중') : 'USB 전원 · 충전 중 (표시값은 실제보다 높음)'}`}
            </Text>
          </View>
        </View>
      </Card>
      <Card title="상태 비콘 (!CAR)">
        <KV rows={[
          ['송신 횟수', s ? `${s.bcn_n}회` : '—'],
          ['다음 비콘', s ? (s.bcn_in === null ? (s.parked ? '—' : '꺼짐 (주행 중)') : dur(s.bcn_in - drift)) : '—'],
        ]} />
        <Text style={{ fontFamily: t.mono, fontSize: 12, color: t.sub, backgroundColor: t.bg, padding: 8, borderRadius: 8, marginVertical: 8 }}>
          {v?.lastBeacon ? v.lastBeacon.replace(/\t/g, '  ⇥  ') : '아직 송신한 비콘이 없습니다'}
        </Text>
        <Btn label="지금 비콘 보내기" ghost small onPress={() => connections.link(l.deviceId)?.command('BCN')} />
      </Card>
      <Accordion title="설정 · 상세" subtitle={s ? `노드 ${s.nodes}개 · RSSI ${s.rssi ?? '—'} dBm · 가동 ${dur(s.up + drift)}` : undefined}>
        <Text style={[st.sub, { color: t.sub }]}>LoRa 링크</Text>
        <KV rows={[
          ['메시', s ? (s.radio ? `SX1262 응답 없음 (${s.radio})` : s.link ? '수신 중' : '3분 넘게 조용함') : '—', s?.radio ? t.bad : undefined],
          ['들리는 노드', s ? `${s.nodes}개` : '—'],
          ['마지막 수신 RSSI', s?.rssi == null ? '—' : `${s.rssi} dBm`],
          ['수신 / 중복 / 손상', s ? `${s.rx} / ${s.dup} / ${s.bad}` : '—'],
          ['송신 / LBT 양보', s ? `${s.tx} / ${s.lbt}` : '—'],
          ['가동 시간', s ? dur(s.up + drift) : '—'],
          ['무선 설정', h ? `${h.freq} MHz · SF${h.sf} · ${h.dbm} dBm · v${h.proto} · fw ${h.fw}` : '—'],
        ]} />
        <TxPower l={l} now={now} />
        <Text style={[st.sub, { color: t.sub }]}>표시 이름</Text>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <TextInput value={name} onChangeText={setName} maxLength={24} placeholder="CAR01" placeholderTextColor={t.sub}
            style={[st.input, { color: t.ink, backgroundColor: t.bg, borderColor: t.line }]} />
          <Btn label="저장" ghost onPress={() => { const v2 = name.trim(); if (v2) connections.link(l.deviceId)?.command('ID ' + v2); }} />
        </View>
      </Accordion>
    </>
  );
}

/** CS distance calibration: two nodes at a known distance, a couple of visits, one tap. */
function CsCalibration({ l, now }: { l: LinkInfo; now: number }) {
  const t = useTheme();
  const nav = useNavigation<any>();
  const v = l.vehicle;
  const h = v?.hello ?? null;
  const [trueM, setTrueM] = useState('1.00');
  const [busy, setBusy] = useState(false);
  const visits = (v?.csVisits ?? []).filter((c) => now - c.at < 120_000);
  const peer = visits[0]?.peer;
  const samePeer = visits.filter((c) => c.peer === peer);
  const measures = h?.cs === 'initiator' || h?.cs === 'dual';
  const cal = v?.status?.cscal ?? h?.cs_cal_cm ?? 0;
  // Dual pair: the other node is connected too, measures, and has been measuring US.
  const links = useStore((st2) => st2.links);
  const partner = Object.values(links).find((l2) => {
    if (l2.deviceId === l.deviceId || l2.state !== 'connected') return false;
    const h2 = l2.vehicle?.hello;
    if (!(h2?.cs === 'dual' || h2?.cs === 'initiator')) return false;
    const mine = (l2.vehicle?.csVisits ?? []).filter((c) => now - c.at < 120_000 && c.peer === h?.id);
    return mine.length >= 2;
  });
  const oldFw = h && h.cs_cal_cm === undefined;
  const send = async (cmd: string) => {
    setBusy(true);
    try { await connections.link(l.deviceId)?.command(cmd); } finally { setTimeout(() => setBusy(false), 800); }
  };
  return (
    <Card title="CS 거리 보정">
      <Text style={{ color: t.sub, fontSize: 12, lineHeight: 18 }}>
        {measures
          ? '이 노드와 짝 노드를 정확히 아래 거리만큼 떨어뜨리고, 측정(방문)이 2회 이상 들어온 뒤 확인을 누르세요. 최근 2분간 같은 피어에게 잰 raw ifft의 중앙값에서 참값을 뺀 값이 노드 NVS에 저장되고, 이후 모든 ifft·phase-slope에서 빠집니다. 듀얼 노드는 각자 자기 오프셋을 가지므로 양쪽 모두 보정합니다.'
          : '이 노드는 reflector라 거리를 재지 않습니다. 보정은 측정하는 쪽(initiator / dual)에 연결해서 하세요.'}
      </Text>
      {oldFw ? <Text style={{ color: t.warn, fontSize: 12, marginTop: 6 }}>이 노드 펌웨어는 CSCAL을 모릅니다 (hello에 cs_cal_cm 없음). 보정 PR을 머지·플래시한 뒤 다시 하세요.</Text> : null}
      <KV rows={[
        ['현재 보정값', `${cal} cm${cal === 0 ? ' (없음)' : ''}`],
        ['최근 2분 방문', visits.length ? `${samePeer.length}회 · 피어 ${peer} · raw ${samePeer.map((c) => c.raw ?? c.ifft).filter((x) => x !== null).map((x) => (x as number).toFixed(2)).join(', ')} m` : '아직 없음'],
      ]} />
      <View style={{ flexDirection: 'row', gap: 8, marginTop: 8, alignItems: 'center' }}>
        <Text style={{ color: t.sub, fontSize: 13 }}>실제 거리</Text>
        <TextInput value={trueM} onChangeText={setTrueM} keyboardType="decimal-pad" placeholder="1.00" placeholderTextColor={t.sub}
          style={[st.input, { flex: 0, width: 90, color: t.ink, backgroundColor: t.bg, borderColor: t.line, textAlign: 'center' }]} />
        <Text style={{ color: t.sub, fontSize: 13 }}>m</Text>
        <View style={{ flex: 1 }} />
        <Btn label="확인 · 보정 저장" disabled={!measures || busy || samePeer.length < 2 || !(Number(trueM) >= 0.1)} onPress={() => void send(`CSCAL ${Number(trueM).toFixed(2)}`)} />
      </View>
      <View style={{ flexDirection: 'row', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
        {partner ? (
          <Btn label={`짝 노드 ${partner.vehicle?.hello?.id}도 같이 보정`} small disabled={busy || samePeer.length < 2 || !(Number(trueM) >= 0.1)}
            onPress={() => { const c = `CSCAL ${Number(trueM).toFixed(2)}`; void send(c); void connections.link(partner.deviceId)?.command(c); }} />
        ) : null}
        <Btn label="보정 초기화" ghost small danger disabled={!measures || busy || cal === 0} onPress={() => void send('CSCAL clear')} />
        <Btn label="두 노드 골라서 보정 →" ghost small onPress={() => nav.navigate('더보기', { screen: 'CsCal' })} />
      </View>
    </Card>
  );
}

/** Fan node (hello.kind 'fan'): duty, RPM and the FAN verb. */
function FanCard({ l }: { l: LinkInfo }) {
  const t = useTheme();
  const s = l.vehicle?.status ?? null;
  const h = l.vehicle?.hello ?? null;
  const [pct, setPct] = useState('');
  const send = (v: number) => void connections.link(l.deviceId)?.command(`FAN ${v}`);
  const custom = Number(pct);
  return (
    <Card title={`팬${h?.name ? ` · ${h.name}` : ''}`}>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {[['듀티 %', fmt(s?.duty, 0)], ['RPM', fmt(s?.rpm, 0)]].map(([k, val], i) => (
          <View key={i} style={[st.metric, { backgroundColor: t.bg }]}>
            <Text style={{ fontSize: 21, fontWeight: '700', color: t.ink, fontVariant: ['tabular-nums'] }}>{val}</Text>
            <Text style={{ fontSize: 11, color: t.sub }}>{k}</Text>
          </View>
        ))}
      </View>
      <View style={{ flexDirection: 'row', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
        {[0, 25, 50, 75, 100].map((v) => <Btn key={v} label={`${v}%`} small ghost={s?.duty !== v} onPress={() => send(v)} />)}
      </View>
      <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
        <TextInput value={pct} onChangeText={setPct} keyboardType="number-pad" maxLength={3} placeholder="0-100" placeholderTextColor={t.sub}
          style={[st.input, { color: t.ink, backgroundColor: t.bg, borderColor: t.line }]} />
        <Btn label="적용" ghost disabled={pct === '' || !(custom >= 0 && custom <= 100)} onPress={() => send(Math.round(custom))} />
      </View>
      <KV rows={[
        ['LoRa 송신', s ? (s.txon ? '켬' : '꺼짐') : '—', s && !s.txon ? t.bad : undefined],
        ['모듈 CRC', s?.crc === 1 ? '켬' : s?.crc === 0 ? '꺼짐' : '확인 안 됨'],
        ['마지막 리셋', s?.rst ?? '—'],
      ]} />
    </Card>
  );
}

/** Mask node (nRF54L15: hello.kind 'air' | 'anchor'): gas (if any), Channel Sounding, mesh, clock. */
/**
 * NEAR — proximity LED (seeeed PR #22, XIAO builds only; shown when hello carries the `near` key).
 * `NEAR <id>` picks the target and turns the LED on, `NEAR on` re-enables the saved target,
 * `NEAR off` turns it off but keeps the target. The node answers with a cfg line that updates hello.
 */
function NearControls({ l, h, nodes, nearIn, setNearIn }: { l: LinkInfo; h: NonNullable<LinkInfo['vehicle']>['hello']; nodes: Record<string, { id: string; online: boolean; lastSeen: number }>; nearIn: string; setNearIn: (v: string) => void }) {
  const t = useTheme();
  const self = h?.id ?? null;
  const target = h?.near_id ?? null;
  const on = !!h?.near;
  // Nearby nodes to pick from: the discovered map, online first, this node excluded, the saved target always listed.
  const candidates = Object.values(nodes).filter((x) => x.id !== self).sort((a, b) => (a.online === b.online ? b.lastSeen - a.lastSeen : a.online ? -1 : 1)).slice(0, 10).map((x) => x.id);
  if (target && !candidates.includes(target)) candidates.unshift(target);
  const send = (cmd: string) => connections.link(l.deviceId)?.command(cmd);
  const manual = nearIn.trim().toUpperCase();
  const manualOk = /^[A-Z][0-9A-F]{2}$/.test(manual) && manual !== self;
  const err = l.vehicle?.lastCmdErr;
  const nearErr = err && Date.now() - err.at < 15000 && /NEAR|proximity/i.test(err.s) ? err.s : null;
  return (
    <View style={{ marginTop: 10 }}>
      <Text style={{ color: t.sub, fontSize: 12, marginBottom: 6 }}>근접 LED (NEAR) · 대상 노드까지의 CS 거리로 XIAO LED가 깜빡입니다 — 가까울수록 빨리. 재부팅 후 유지.</Text>
      <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap', marginBottom: 6 }}>
        {candidates.map((id) => (
          <Btn key={id} label={id === target ? `${id} ✓` : id} small ghost={id !== target} onPress={() => send(`NEAR ${id}`)} />
        ))}
        {candidates.length === 0 ? <Text style={{ color: t.sub, fontSize: 12 }}>주변 노드가 아직 없습니다 — 아래에 id를 직접 넣으세요.</Text> : null}
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <TextInput value={nearIn} onChangeText={setNearIn} placeholder="대상 id (예: P16)" placeholderTextColor={t.sub} autoCapitalize="characters" autoCorrect={false} maxLength={3}
          style={{ flex: 1, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, fontSize: 14, color: t.ink, backgroundColor: t.bg, borderColor: nearIn && !manualOk ? t.bad : t.line, fontFamily: t.mono }} />
        <Btn label="대상 지정 + 켬" small disabled={!manualOk} onPress={() => { send(`NEAR ${manual}`); setNearIn(''); }} />
        <Btn label={on ? '끄기' : '켜기'} small ghost={!on} disabled={!on && !target} onPress={() => send(on ? 'NEAR off' : 'NEAR on')} />
      </View>
      {!on && !target ? <Text style={{ color: t.sub, fontSize: 11, marginTop: 4 }}>대상을 먼저 고르면 바로 켜집니다 (대상 없이 켜기는 노드가 거부).</Text> : null}
      {nearErr ? <Text style={{ color: t.bad, fontSize: 12, marginTop: 4 }}>노드 거부: {nearErr}</Text> : null}
    </View>
  );
}

function AirCard({ l, now }: { l: LinkInfo; now: number }) {
  const t = useTheme();
  const nav = useNavigation<any>();
  const v = l.vehicle;
  const s = v?.status ?? null;
  const h = v?.hello ?? null;
  const [name, setName] = useState(h?.name ?? '');
  const [nodeId, setNodeId] = useState(h?.id ?? '');
  const [idErr, setIdErr] = useState('');
  useEffect(() => { if (h?.name !== undefined) setName(h.name); }, [h?.name]);
  useEffect(() => { if (h?.id) setNodeId(h.id); }, [h?.id]);
  const sharePosition = useStore((st2) => st2.settings.sharePosition);
  const nodes = useStore((st2) => st2.nodes);
  const [nearIn, setNearIn] = useState('');
  const drift = s ? (now - s.at) / 1000 : 0;
  const gst = s?.gst ?? '-';
  const gasState = gst[0] === 'R' ? '측정 중' : gst[0] === 'W' ? `예열 중${s?.gwarm ? ` · ${s.gwarm}초 남음` : ''}` : '센서 없음';
  const alarm = !!s?.galarm;
  const cs = v?.lastCs ?? null;
  const hasGas = !!h?.gas;
  const csmode = s?.csmode ?? h?.csmode ?? null; // PR #12 firmware only
  // seeeed PR #23 track build: holds links to all anchors; EVAC/TAG are silent no-ops and CSCAL errs there.
  const track = h?.cs === 'track';
  const turn = v?.trkTurn ?? null;
  const trkLinks = Object.values(v?.trk ?? {}).filter((x) => now - x.at < 30_000).sort((a, b) => a.a.localeCompare(b.a));
  const turnLabel: Record<string, string> = { wait: '대기 (다른 태그 차례)', acq: '앵커 잡는 중', hold: '유지', rest: '쉬는 중', near: '근접 대상 앵커만' };
  const cmdErr = v?.lastCmdErr;
  const trackErr = cmdErr && now - cmdErr.at < 15000 && /TRACK|track build/i.test(cmdErr.s) ? cmdErr.s : null;
  return (
    <>
      {alarm ? <Banner kind="hot" text={`CO ${fmt(s?.gco, 0)} ppm — 임계값 ${h?.co_warn ?? '?'} ppm 초과. 환기하세요.`} /> : null}
      {hasGas ? <Card title={`공기질${h?.gas && h.gas !== 'none' ? ` · ${h.gas}` : ''}`}>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {[['CO ppm', fmt(s?.gco, 0), alarm], ['ratio', fmt(s?.gratio, 2), false], ['mV', fmt(s?.gmv, 0), false]].map(([k, val, hot], i) => (
            <View key={i} style={[st.metric, { backgroundColor: t.bg }]}>
              <Text style={{ fontSize: 21, fontWeight: '700', color: hot ? t.bad : t.ink, fontVariant: ['tabular-nums'] }}>{val as string}</Text>
              <Text style={{ fontSize: 11, color: t.sub }}>{k as string}</Text>
            </View>
          ))}
        </View>
        <Text style={{ color: t.sub, fontSize: 12, marginTop: 8 }}>{gasState}{h?.co_warn ? ` · 경보 임계 ${h.co_warn} ppm` : ''}</Text>
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
          <Btn label="깨끗한 공기 기준 재설정 (CAL)" ghost small onPress={() => connections.link(l.deviceId)?.command('CAL')} />
        </View>
      </Card> : null}
      {isFanNode(h) ? <FanCard l={l} /> : <Card title={`Channel Sounding${h?.cs && h.cs !== 'none' ? ` · ${h.cs}` : ''}`}>
        <KV rows={[
          ['상태', s?.cs ?? '—'],
          ['CS 링크', s ? (s.cslink ? `연결됨${s.cspeer ? ` · ${s.cspeer}` : ''}` : '없음') : '—'],
          ['마지막 거리 (ifft, 보정 후)', s?.csd != null ? `${fmt(s.csd, 2)} m` : '—'],
          ['마지막 방문', cs ? `${cs.peer} · ifft ${fmt(cs.ifft, 2)}${cs.raw != null ? ` (raw ${fmt(cs.raw, 2)})` : ''}${cs.ifftMin != null ? ` · min ${fmt(cs.ifftMin, 2)}` : ''} · ps ${fmt(cs.ps, 2)} · rtt ${fmt(cs.rtt, 2)} m · ${dur((now - cs.at) / 1000)} 전` : '—'],
          ...(h?.evac ? [['대피 유도 대상', s?.evac ? `${s.evac}` : '없음'] as [string, string]] : []),
          // seeeed PR #22: the XIAO user LED blinks faster the closer the target is (8 m → 2 s, 0.5 m → 120 ms)
          ...(track ? [['트랙', turn ? `${turnLabel[turn.st] ?? turn.st}${turn.by ? ` · ${turn.by}` : ''} · ${turn.up}/${trkLinks.length || 4} 링크 · 여유 ${turn.free} · ${dur((now - turn.at) / 1000)} 전` : trkLinks.length ? `${trkLinks.filter((x) => x.up).length}/${trkLinks.length} 링크` : '통계 대기 중 (5 s)', turn && turn.st === 'hold' ? t.good : undefined] as [string, string, string | undefined]] : []),
          ...(h?.near !== undefined ? [['근접 LED', s?.near_m != null ? `${h.near_id ?? '?'}까지 ${fmt(s.near_m, 2)} m · 깜빡임` : h.near ? `켬 · ${h.near_id ? `${h.near_id} 탐색 중 (거리 없음)` : '대상 없음'}` : `끔${h.near_id ? ` · 대상 ${h.near_id} 저장됨` : ''}`, s?.near_m != null ? t.good : undefined] as [string, string, string | undefined]] : []),
        ]} />
        {track && typeof h?.track === 'boolean' ? (
          <View style={{ marginTop: 10 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text style={{ color: t.sub, fontSize: 12, flex: 1 }}>고속 측위 (TRACK, 재부팅 후 유지) · 지금 {h.track ? '켬' : '끔'}</Text>
              <Btn label={h.track ? '측위 끄기' : '측위 켜기'} small ghost={h.track} onPress={() => connections.link(l.deviceId)?.command(`TRACK ${h.track ? 'off' : 'on'}`)} />
            </View>
            {!h.track ? <Text style={{ color: t.warn, fontSize: 11, marginTop: 4 }}>꺼짐: 방 앵커 링크를 모두 놓고 스캔을 멈춥니다. 거리(cs)와 링크(up)가 끊기고, 근접 LED가 켜져 있으면 그 대상 앵커 하나만 잡습니다.</Text> : null}
            {trackErr ? <Text style={{ color: t.bad, fontSize: 12, marginTop: 4 }}>노드 거부: {trackErr}</Text> : null}
          </View>
        ) : null}
        {track && trkLinks.length ? (
          <View style={{ marginTop: 8, gap: 2 }}>
            {trkLinks.map((x) => {
              // dropped-procedure reasons that are non-zero, hot ones (abort, gave-up) in red
              const why = x.why.map((n, i) => (n > 0 ? { i, n } : null)).filter((w): w is { i: number; n: number } => !!w);
              return (
                <Text key={x.a} style={{ fontFamily: t.mono, fontSize: 11, color: x.up ? t.ink : t.sub }}>
                  {x.a} {x.up ? '●' : '○'} {x.hz !== null ? `${x.hz.toFixed(1)} Hz` : '—'} · ok {x.ok} / bad {x.bad}{x.lat !== null ? ` · lat ${x.lat}${x.latmax !== null ? `/${x.latmax}` : ''} ms` : ''}{x.rssi !== null ? ` · ${x.rssi} dBm` : ''}{x.ch !== null ? ` · ch ${x.ch}` : ''}{x.pw !== null ? ` · ${x.pw} dBm TX` : ''}{x.setups !== null && x.setups > 1 ? ` · 재연결 ${x.setups - 1}` : ''}
                  {why.length ? <Text style={{ color: t.sub }}>{'\n   '}버림: {why.map((w, k) => <Text key={w.i} style={{ color: TRK_WHY_HOT.includes(w.i) ? t.bad : t.sub }}>{k ? ' · ' : ''}{TRK_WHY[w.i] ?? `#${w.i}`} {w.n}</Text>)}</Text> : null}
                </Text>
              );
            })}
            <Text style={{ color: t.sub, fontSize: 10, marginTop: 2 }}>ok/bad는 링크가 오른 뒤 누적 · lat = 앵커 데이터 도착까지 ms (5 s 평균/최대) · ch = 양쪽 품질 HIGH였던 채널 수 (최대 ~72)</Text>
          </View>
        ) : null}
        {h?.near !== undefined ? <NearControls l={l} h={h} nodes={nodes} nearIn={nearIn} setNearIn={setNearIn} /> : null}
        {csmode ? (
          <View style={{ marginTop: 10 }}>
            <Text style={{ color: t.sub, fontSize: 12, marginBottom: 6 }}>CS 역할 (CS &lt;mode&gt;, 재부팅 후 유지) · 지금 {csmode}</Text>
            <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
              {([['off', '끔 (엣지 라우터용)'], ['anchor', '앵커 (측정당하기만)'], ['dual', '기본 (dual)'], ['tag', '태그 (방 측위)']] as [string, string][]).map(([m, label]) => (
                <Btn key={m} label={label} small ghost={csmode !== m} onPress={() => connections.link(l.deviceId)?.command(`CS ${m}`)} />
              ))}
            </View>
          </View>
        ) : null}
        {(h?.evac || csmode) && !track ? (
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
            {!csmode ? <Btn label={s?.tag ? '태그 모드 끄기' : '태그 모드 켜기'} ghost small onPress={() => connections.link(l.deviceId)?.command(`TAG ${s?.tag ? 'off' : 'on'}`)} /> : null}
            {s?.tag || csmode === 'tag' ? <Btn label="앵커 보정 (방 측위)" small onPress={() => nav.navigate('AnchorCalib', { tag: h?.id })} /> : null}
            {s?.evac ? <Btn label="대피 유도 해제" ghost small onPress={() => connections.link(l.deviceId)?.command('EVAC off')} /> : null}
          </View>
        ) : null}
        {track ? (
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
            <Btn label="앵커 보정 (방 측위)" small onPress={() => nav.navigate('AnchorCalib', { tag: h?.id })} />
          </View>
        ) : null}
      </Card>}
      {h?.cs && h.cs !== 'none' && !track ? <CsCalibration l={l} now={now} /> : null}
      <Accordion title="설정 · 상세" subtitle={[
        s ? `노드 ${s.nodes}개 · RSSI ${s.rssi ?? '—'} dBm` : null,
        s?.time ? `시계 ${new Date(s.time.epoch * 1000).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })}` : null,
        sharePosition ? '위치 공유 켬' : null,
      ].filter(Boolean).join(' · ') || undefined}>
      {h?.time ? (
        <>
          <Text style={[st.sub, { color: t.sub }]}>노드 시계 (!TM)</Text>
          <KV rows={[
            ['노드가 가진 시각', s?.time ? `${new Date(s.time.epoch * 1000).toLocaleString('ko-KR')} · ${s.time.src === 'P' ? '폰' : s.time.src} · 동기 ${dur(s.time.age)} 전` : '아직 없음 (연결 시 자동 전송)'],
          ]} />
          <Btn label="지금 시계 전송" ghost small style={{ marginTop: 8, alignSelf: 'flex-start' }} onPress={() => connections.link(l.deviceId)?.command(`TIME ${Math.floor(Date.now() / 1000)}`)} />
        </>
      ) : null}
      </Accordion>
      {hasGas ? <Card title="공기질 비콘 (!AIR)">
        <KV rows={[
          ['송신 횟수', s ? `${s.bcn_n}회` : '—'],
          ['다음 비콘', s ? (s.bcn_in === null ? '—' : dur(s.bcn_in - drift)) : '—'],
          ['BLE 메시', s ? (s.mesh ? `준비됨${h?.mesh ? ` · 0x${h.mesh.toString(16).padStart(4, '0')}` : ''}` : '꺼짐') : '—'],
        ]} />
        <Text style={{ fontFamily: t.mono, fontSize: 12, color: t.sub, backgroundColor: t.bg, padding: 8, borderRadius: 8, marginVertical: 8 }}>
          {v?.lastBeacon ? v.lastBeacon.replace(/\t/g, '  ⇥  ') : '아직 송신한 비콘이 없습니다'}
        </Text>
        <Btn label="지금 비콘 보내기" ghost small onPress={() => connections.link(l.deviceId)?.command('BCN')} />
      </Card> : null}
      <Accordion title="LoRa 링크 · 릴레이 · 위치 공유 · 이름/ID" subtitle={h ? `${h.freq} MHz · SF${h.sf} · fw ${h.fw}${h.relay !== undefined ? ` · 릴레이 ${(s?.relay ?? h.relay) ? '켬' : '끔'} · ttl ${s?.ttl ?? h.ttl ?? 3}` : ''}` : undefined}>
        {h?.relay !== undefined ? (
          <>
            <Text style={[st.sub, { color: t.sub }]}>LoRa 릴레이 · ttl 상한 (BLE v1.4)</Text>
            <KV rows={[
              ['릴레이 역할', (s?.relay ?? h.relay) ? `켬 · 부팅 후 ${s?.fwd ?? 0}프레임 재전송` : '끔 (엔드포인트)'],
              ['내보내는 ttl 상한', `${s?.ttl ?? h.ttl ?? 3}${(s?.ttl ?? h.ttl ?? 3) < 3 ? ' — 다른 노드에서 이 노드의 직접 프레임이 "N홉 경유"로 보입니다' : ''}`],
            ]} />
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
              <Btn label={(s?.relay ?? h.relay) ? '릴레이 끄기' : '릴레이 켜기'} ghost small onPress={() => connections.link(l.deviceId)?.command(`RELAY ${(s?.relay ?? h.relay) ? 0 : 1}`)} />
              {[1, 2, 3].map((n) => (
                <Btn key={n} label={`ttl ${n}`} small ghost={(s?.ttl ?? h.ttl ?? 3) !== n} onPress={() => connections.link(l.deviceId)?.command(`TTL ${n}`)} />
              ))}
            </View>
            <Text style={{ color: t.sub, fontSize: 11, marginTop: 4 }}>
              릴레이를 켜면 heltec-relay와 같은 규칙으로 새 프레임(ttl &gt; 1)을 ttl−1로 재전송합니다. 두 값 모두 노드에 영구 저장되고 즉시 적용됩니다. ttl은 이 노드가 직접 내보내는 채팅·!AIR/!CS/!POS/!TM·PONG에만 걸리고 HB(항상 1)와 재전송에는 영향이 없습니다.
            </Text>
          </>
        ) : null}
        <Text style={[st.sub, { color: t.sub }]}>LoRa 링크</Text>
        <KV rows={[
          ['메시', s ? (s.radio ? `SX1262 응답 없음 (${s.radio})` : s.link ? '수신 중' : '3분 넘게 조용함') : '—', s?.radio ? t.bad : undefined],
          ['들리는 노드', s ? `${s.nodes}개` : '—'],
          ['마지막 수신 RSSI', s?.rssi == null ? '—' : `${s.rssi} dBm`],
          ['수신 / 중복 / 손상', s ? `${s.rx} / ${s.dup} / ${s.bad}` : '—'],
          ['송신 / LBT 양보', s ? `${s.tx} / ${s.lbt}` : '—'],
          ['가동 시간', s ? dur(s.up + drift) : '—'],
          ['무선 설정', h ? `${h.freq} MHz · SF${h.sf} · ${h.dbm} dBm · v${h.proto} · fw ${h.fw}${h.board ? ` · ${h.board}` : ''}` : '—'],
          ['BLE MTU', s?.phone_mtu ?? '—'],
        ]} />
        {!hasGas ? <Btn label={isFanNode(h) ? '!FS 지금 보내기' : 'HB 비콘 지금 보내기'} ghost small style={{ marginTop: 8, alignSelf: 'flex-start' }} onPress={() => connections.link(l.deviceId)?.command('BCN')} /> : null}
        <TxPower l={l} now={now} />
        <ForwardGrid l={l} />
        <Text style={[st.sub, { color: t.sub }]}>내 위치 공유 (!POS)</Text>
        <KV rows={[
          ['공유', sharePosition ? '켬 — 1분마다 폰 위치를 노드에 전달' : '꺼짐 (설정 → 지도에서 켜기)', sharePosition ? t.good : undefined],
          ['노드가 가진 위치', s?.pos ? `${s.pos.lat.toFixed(5)}, ${s.pos.lon.toFixed(5)}${s.pos.acc != null ? ` ±${s.pos.acc} m` : ''} · ${dur(s.pos.age)} 전` : '없음'],
          ['노드 지원', h?.pos ? '예' : '아니요 (펌웨어 BLE v1.2 필요)'],
        ]} />
        {!isFanNode(h) ? <>
        <Text style={[st.sub, { color: t.sub }]}>표시 이름 / 노드 ID</Text>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <TextInput value={name} onChangeText={setName} maxLength={24} placeholder="AIR01" placeholderTextColor={t.sub}
            style={[st.input, { color: t.ink, backgroundColor: t.bg, borderColor: t.line }]} />
          <Btn label="저장" ghost onPress={() => { const v2 = name.trim(); if (v2) connections.link(l.deviceId)?.command('ID ' + v2); }} />
        </View>
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
          <TextInput value={nodeId} onChangeText={(v) => { setNodeId(v.toUpperCase()); setIdErr(''); }} maxLength={3} autoCapitalize="characters" placeholder="P21" placeholderTextColor={t.sub}
            style={[st.input, { color: t.ink, backgroundColor: t.bg, borderColor: idErr ? t.bad : t.line, fontFamily: t.mono }]} />
          <Btn label="노드 ID 저장" ghost onPress={() => {
            const v2 = nodeId.trim().toUpperCase();
            if (!/^[A-Z][0-9A-F]{2}$/.test(v2)) { setIdErr('역할 문자 + 16진수 2자리 (예: P21)'); return; }
            if (v2 === h?.id) { setIdErr('지금 id와 같습니다'); return; }
            void connections.link(l.deviceId)?.command('NODEID ' + v2);
          }} />
        </View>
        <Text style={{ color: idErr ? t.bad : t.sub, fontSize: 11, marginTop: 4 }}>
          {idErr || '라우팅 id는 메시 전체에서 유일해야 합니다. P10–P17은 ME25LS02 플릿, P20–P23·P50은 콤보 보드가 씁니다. 저장 후 노드가 알려주는 대로 재부팅이 필요할 수 있습니다.'}
        </Text>
        </> : null}
      </Accordion>
    </>
  );
}

export default function StatusScreen() {
  const t = useTheme();
  const nav = useNavigation<any>();
  const now = useNow();
  const links = useStore((s) => s.links);
  const devices = useStore((s) => s.devices);
  const alerts = useStore((s) => s.alerts);
  const clearAlert = useStore((s) => s.clearAlert);
  const fieldMode = useStore((s) => s.settings.fieldMode);
  const live = fieldMode ? [] : activeAlerts(alerts, now); // field mode: no !AL banner
  const list = Object.values(devices);
  const collapsed = useStore((s) => s.collapsed);
  const setCollapsed = useStore((s) => s.setCollapsed);
  return (
    <ScrollView style={{ flex: 1, backgroundColor: t.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 32 }}>
      <SosBanner />
      {live.map((a) => (
        <Banner key={a.id} kind="alert" onPress={() => clearAlert(a.id)}
          text={`${a.mtype === 'T' ? '[훈련] ' : ''}재난경보 (${a.from}) · 심각도 ${a.sev} — ${a.text}`} />
      ))}
      {list.length === 0 ? (
        <Card>
          <Empty text={'연결된 장치가 없습니다.\nT-Deck 게이트웨이 또는 차량 페이저를 추가하면 백그라운드에서도 자동 연결됩니다.'} />
          <Btn label="장치 찾기" onPress={() => nav.navigate('더보기', { screen: 'Devices' })} />
        </Card>
      ) : null}
      {list.map((d) => {
        const l = links[d.id];
        const connected = l?.state === 'connected';
        const open = !collapsed[d.id];
        return (
          <View key={d.id}>
            <Pressable onPress={() => setCollapsed(d.id, open)} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 }}>
              <Text style={{ color: t.sub, fontSize: 13, width: 14 }}>{open ? '▾' : '▸'}</Text>
              <Dot on={connected} />
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 17, fontWeight: '600', color: t.ink }}>{l?.name || d.name}</Text>
                <Text style={{ fontSize: 12, color: t.sub }}>
                  {connected ? (l?.kind === 'vehicle' && l.vehicle?.status && now - l.vehicle.status.at > 30_000
                    ? `연결됨 · 상태(st) ${dur((now - l.vehicle.status.at) / 1000)}째 멈춤 — 노드 대시 스레드 정지 의심, 끊기 → 연결`
                    : l?.kind === 'vehicle' && !l.vehicle?.hello ? '연결됨 · hello 미수신' : '연결됨') : l?.state === 'reconnecting' ? '재연결 중…' : l?.state === 'connecting' ? '연결 중…' : d.autoConnect ? '대기 중' : '수동 연결 꺼짐'}
                  {l?.lastError ? ` · ${l.lastError}` : ''}
                  {d.lastPos ? ` · 📍 ${connected ? '폰과 같은 위치' : `마지막 접속 ${new Date(d.lastPos.at).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })}`}` : ''}
                </Text>
              </View>
              {connected
                ? <Btn label="끊기" ghost small onPress={() => connections.forget(d.id, false)} />
                : <Btn label="연결" small onPress={() => connections.want(d.id)} />}
            </Pressable>
            {open && connected && l?.kind === 'tdeck' ? <TDeckCard l={l} /> : null}
            {open && connected && l?.kind === 'vehicle' && isMaskLink(l, d) ? <AirCard l={l} now={now} /> : null}
            {open && connected && l?.kind === 'vehicle' && !isMaskLink(l, d) ? <VehicleCard l={l} now={now} /> : null}
          </View>
        );
      })}
    </ScrollView>
  );
}

const st = StyleSheet.create({
  sub: { fontSize: 12, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.8, marginTop: 12, marginBottom: 8 },
  metric: { flex: 1, borderRadius: 10, paddingVertical: 10, alignItems: 'center' },
  input: { flex: 1, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9, fontSize: 15 },
});
