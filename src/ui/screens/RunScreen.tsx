// 실험(Run) 탭 — field-test run mode: distance / PDR / self-healing measurement.
// One run = one id shared by every phone taking part. The tx phone sends !TX probes through
// its node; every other phone files what its node hears (RxSample) and marks outages.
import React, { useEffect, useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useStore } from '../../store/useStore';
import { Run, RunRole } from '../../store/types';
import { Accordion, Banner, Btn, Card, Empty, KV, Pill } from '../components/Base';
import { dur, hhmm, useTheme } from '../theme';
import { pdr, pdrWindow, recoveryStats, recoveryTimes } from '../../protocol/pdr';
import { SosBanner } from '../components/SosBanner';
import { fmtDist } from '../../protocol/geo';
import { runner, measureNtpOffsetMs } from '../../services/runner';
import { connections } from '../../ble/connection';
import { runCsv, runCsvName, nextRunId } from '../../services/runlog';
import { shareTextFile } from '../../services/exportFile';
import { TX_RUN_RE } from '../../protocol/l1';

const ROLES: Array<[RunRole, string]> = [['tx', '송신'], ['relay', '릴레이'], ['gw', '게이트웨이'], ['observer', '관찰']];

function useNow(ms = 1000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return now;
}

function Chip({ label, on, onPress, color }: { label: string; on: boolean; onPress: () => void; color?: string }) {
  const t = useTheme();
  const c = color ?? t.accent;
  return (
    <Pressable onPress={onPress} style={[st.chip, { borderColor: on ? c : t.line, backgroundColor: t.card }]}>
      <Text style={{ fontSize: 12, fontWeight: on ? '600' : '400', color: on ? c : t.sub }}>{label}</Text>
    </Pressable>
  );
}

function NumField({ label, value, onChange, unit, width = 76 }: { label: string; value: string; onChange: (v: string) => void; unit?: string; width?: number }) {
  const t = useTheme();
  return (
    <View style={{ alignItems: 'center' }}>
      <Text style={{ color: t.sub, fontSize: 11, marginBottom: 3 }}>{label}</Text>
      <TextInput value={value} onChangeText={onChange} keyboardType="numbers-and-punctuation" placeholderTextColor={t.sub}
        style={[st.input, { width, color: t.ink, backgroundColor: t.bg, borderColor: t.line, textAlign: 'center' }]} />
      {unit ? <Text style={{ color: t.sub, fontSize: 10, marginTop: 2 }}>{unit}</Text> : null}
    </View>
  );
}

/** Setup card: shown when no run is active. */
function Setup({ onStarted }: { onStarted: (id: string) => void }) {
  const t = useTheme();
  const runs = useStore((s) => s.runs);
  const links = useStore((s) => s.links);
  const devices = useStore((s) => s.devices);
  const connected = useMemo(() => Object.values(links).filter((l) => l.state === 'connected'), [links]);
  const [id, setId] = useState(() => nextRunId(runs));
  const [role, setRole] = useState<RunRole>('observer');
  const [via, setVia] = useState<string | null>(null);
  const [count, setCount] = useState('25');
  const [interval, setInterval_] = useState('5000');
  const [pwr, setPwr] = useState('');
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const target = connected.find((l) => l.deviceId === via) ?? connected[0] ?? null;
  const txOnTdeck = role === 'tx' && target?.kind === 'tdeck';

  const start = async () => {
    const rid = id.trim();
    if (!TX_RUN_RE.test(rid)) { setErr('런 ID는 영숫자 1–8자'); return; }
    if (!target) { setErr('연결된 장치가 없습니다'); return; }
    if (txOnTdeck) { setErr("T-Deck은 '!'로 시작하는 줄을 거부합니다 — 송신은 마스크 노드/페이저로"); return; }
    const n = Math.max(1, Math.floor(Number(count) || 0));
    const iv = Math.max(200, Math.floor(Number(interval) || 0));
    const pw = pwr.trim() === '' ? null : Math.round(Number(pwr));
    if (pw !== null && !Number.isFinite(pw)) { setErr('TX 출력은 dBm 정수'); return; }
    setErr(''); setBusy(true);
    try {
      const ntp = await measureNtpOffsetMs();
      const run: Run = {
        id: rid, startedAt: Date.now(), role, via: target.deviceId,
        plan: { count: n, intervalMs: iv, sizeB: 0, pwrDbm: pw }, ntpOffsetMs: ntp, note: note.trim(),
      };
      useStore.getState().startRun(run);
      if (role === 'tx') await runner.startTx(run);
      // a relay-role phone switches its node's PROTOCOL §6 relay on (BLE v1.4 RELAY 1, ttl 3) so the
      // operator does not have to dig through the status tab; older firmware answers err and is left alone
      if (role === 'relay') {
        const link = connections.link(target.deviceId);
        if (target.vehicle?.hello?.relay !== undefined) {
          await link?.command('RELAY 1');
          await link?.command('TTL 3');
          useStore.getState().addMarker({ run: rid, at: Date.now(), kind: 'relay_on', text: '런 시작 — RELAY 1 / TTL 3 자동 전송' });
        } else {
          useStore.getState().addMarker({ run: rid, at: Date.now(), kind: 'note', text: '노드가 RELAY verb를 모름 (hello.relay 없음) — 릴레이 수동 확인' });
        }
      }
      onStarted(rid);
    } catch (e: any) {
      setErr(e?.message ?? String(e));
      useStore.getState().endRun(id.trim());
    } finally { setBusy(false); }
  };

  return (
    <Card title="새 런">
      <Text style={[st.sub, { color: t.sub, marginTop: 0 }]}>런 ID (모든 폰이 같은 값)</Text>
      <TextInput value={id} onChangeText={(v) => setId(v.toUpperCase())} maxLength={8} autoCapitalize="characters" placeholderTextColor={t.sub}
        style={[st.input, { color: t.ink, backgroundColor: t.bg, borderColor: t.line, fontFamily: t.mono, fontSize: 17 }]} />
      <Text style={[st.sub, { color: t.sub }]}>이 폰의 역할</Text>
      <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
        {ROLES.map(([r, label]) => <Chip key={r} label={label} on={role === r} onPress={() => setRole(r)} />)}
      </View>
      <Text style={[st.sub, { color: t.sub }]}>장치</Text>
      {connected.length === 0 ? <Text style={{ color: t.bad, fontSize: 12 }}>연결된 장치가 없습니다 — 상태 탭에서 먼저 연결하세요</Text> : (
        <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
          {connected.map((l) => <Chip key={l.deviceId} label={devices[l.deviceId]?.name ?? l.name} on={target?.deviceId === l.deviceId} onPress={() => setVia(l.deviceId)} />)}
        </View>
      )}
      {txOnTdeck ? <Text style={{ color: t.warn, fontSize: 12, marginTop: 6 }}>T-Deck 게이트웨이는 송신 역할을 못 합니다 ('!' 줄 거부). 관찰/게이트웨이로 쓰세요.</Text> : null}
      {role === 'tx' ? (
        <>
          <Text style={[st.sub, { color: t.sub }]}>송신 계획</Text>
          <View style={{ flexDirection: 'row', gap: 10, justifyContent: 'space-between' }}>
            <NumField label="패킷 수" value={count} onChange={setCount} />
            <NumField label="간격" value={interval} onChange={setInterval_} unit="ms" />
            <NumField label="TX 출력" value={pwr} onChange={setPwr} unit="dBm (비우면 유지)" width={90} />
          </View>
          <Text style={{ color: t.sub, fontSize: 11, marginTop: 6, lineHeight: 16 }}>
            패킷 하나가 공중에선 [SOF]·본문·[EOF] 3프레임 (SF9 ≈ 0.6 s). 실측으로 1 s 간격은 노드 TX 큐가 차서 err가 났고, 5 s가 안전합니다 — 오류 수를 보세요. 화면은 런 동안 켜 둡니다 (백그라운드 가면 송신이 멈춥니다).
          </Text>
        </>
      ) : (
        <>
          <Text style={[st.sub, { color: t.sub }]}>예상 패킷 수 (PDR 분모)</Text>
          <NumField label="송신 폰의 패킷 수" value={count} onChange={setCount} width={120} />
        </>
      )}
      <Text style={[st.sub, { color: t.sub }]}>메모 (지점 · 날씨 · 안테나 높이)</Text>
      <TextInput value={note} onChangeText={setNote} placeholder="대진대 운동장 북측, 맑음, 1.5 m" placeholderTextColor={t.sub} multiline
        style={[st.input, { color: t.ink, backgroundColor: t.bg, borderColor: t.line, minHeight: 44 }]} />
      {err ? <Text style={{ color: t.bad, fontSize: 12, marginTop: 8 }}>{err}</Text> : null}
      <Btn label={busy ? '시작 중… (시계 오프셋 측정)' : role === 'tx' ? '송신 시작' : '기록 시작'} disabled={busy || !target || txOnTdeck} style={{ marginTop: 12 }} onPress={() => void start()} />
    </Card>
  );
}

/** One run — live while active, read-only afterwards. */
function RunView({ runId, now, onBack }: { runId: string; now: number; onBack: () => void }) {
  const t = useTheme();
  const run = useStore((s) => s.runs[runId]);
  const activeRunId = useStore((s) => s.activeRunId);
  const rxLog = useStore((s) => s.rxLog);
  const txLog = useStore((s) => s.txLog);
  const markers = useStore((s) => s.markers);
  const txState = useStore((s) => s.txState);
  const devices = useStore((s) => s.devices);
  const addMarker = useStore((s) => s.addMarker);
  const endRun = useStore((s) => s.endRun);
  const clearRun = useStore((s) => s.clearRun);
  const [memo, setMemo] = useState('');
  if (!run) return <Empty text="런이 없습니다" />;
  const active = activeRunId === runId;
  const mine = rxLog.filter((x) => x.run === runId);
  const other = active ? rxLog.filter((x) => x.run !== runId && x.rxAt >= run.startedAt).length : 0;
  const p = pdr(runId, mine, run.plan.count);
  const w = pdrWindow(runId, mine);
  const partials = mine.filter((x) => x.partial).length;
  const hopMix = [0, 1, 2].map((h) => mine.filter((x) => x.hops === h).length);
  const lat = mine.filter((x) => x.txTs > 0).map((x) => x.rxAt - x.txTs * 1000).sort((a, b) => a - b);
  const latMed = lat.length ? lat[Math.floor(lat.length / 2)] : null;
  const sent = txLog.filter((x) => x.run === runId);
  const pct = p.pdr * 100;
  const pdrColor = p.received === 0 ? t.sub : pct >= 99 ? t.good : pct >= 95 ? t.warn : t.bad;
  const last = mine.length ? mine.reduce((a, b) => (a.rxAt > b.rxAt ? a : b)) : null;
  const rec = recoveryTimes(runId, markers, mine);
  const rs = recoveryStats(rec);
  const mk = markers.filter((m) => m.run === runId);
  const tx = run.role === 'tx' && txState?.runId === runId ? txState : null;
  const mark = (kind: 'relay_off' | 'relay_on' | 'recovered' | 'note', text?: string) => addMarker({ run: runId, at: Date.now(), kind, text });
  const stop = () => {
    if (run.role === 'tx' && runner.isRunning()) void runner.stop(false); else endRun(runId);
  };
  const remove = () => Alert.alert('런 삭제', `${runId}의 패킷 ${mine.length}건과 마커 ${mk.length}건을 지웁니다. 먼저 CSV로 내보내 두세요.`, [
    { text: '취소', style: 'cancel' }, { text: '지우기', style: 'destructive', onPress: () => { clearRun(runId); onBack(); } },
  ]);
  return (
    <>
      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 24, fontWeight: '700', color: t.ink, fontFamily: t.mono }}>{run.id}</Text>
            <Text style={{ color: t.sub, fontSize: 12 }}>
              {ROLES.find(([r]) => r === run.role)?.[1]} · {devices[run.via]?.name ?? run.via} · {hhmm(run.startedAt)} 시작{run.endedAt ? ` · ${dur((run.endedAt - run.startedAt) / 1000)}` : active ? ` · ${dur((now - run.startedAt) / 1000)} 경과` : ''}
            </Text>
          </View>
          <Pill text={active ? '진행 중' : '종료'} color={active ? t.good : undefined} />
        </View>
        {run.note ? <Text style={{ color: t.sub, fontSize: 12, marginTop: 6 }}>{run.note}</Text> : null}
        <KV rows={[
          ['계획', `${run.plan.count}개 · ${run.plan.intervalMs} ms${run.plan.pwrDbm !== null ? ` · ${run.plan.pwrDbm} dBm` : ''}${tx?.lineBytes ? ` · 본문 ${tx.lineBytes} B` : run.plan.sizeB ? ` · 본문 ${run.plan.sizeB} B` : ''}`],
          ['시계 오프셋 (서버−폰)', run.ntpOffsetMs === null ? '측정 못 함 (네트워크 없음)' : `${run.ntpOffsetMs} ms`],
        ]} />
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
          {active ? <Btn label={run.role === 'tx' ? '송신 정지' : '기록 정지'} danger small onPress={stop} /> : null}
          <Btn label="CSV 내보내기" small ghost={active} disabled={mine.length + mk.length + sent.length === 0} onPress={() => void shareTextFile(runCsvName(runId), runCsv(runId))} />
          {!active ? <Btn label="삭제" ghost small danger onPress={remove} /> : null}
          <Btn label="목록" ghost small onPress={onBack} />
        </View>
      </Card>

      {tx ? (
        <Card title="송신">
          <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6 }}>
            <Text style={{ fontSize: 34, fontWeight: '700', color: t.ink, fontVariant: ['tabular-nums'] }}>{tx.sent}</Text>
            <Text style={{ color: t.sub, fontSize: 14 }}>/ {run.plan.count} 전송{tx.errors ? ` · 오류 ${tx.errors}` : ''}</Text>
          </View>
          <KV rows={[
            ['보낸 기록', sent.length ? `${sent.length}건 · ${sent[sent.length - 1].mode === 'l1' ? 'TX verb (1프레임 L1)' : '채팅 본문 (3프레임)'}` : '—'],
            ['다음 패킷', active && tx.nextAt ? `${Math.max(0, Math.round((tx.nextAt - now) / 1000))} s` : '—'],
            ['마지막 오류', tx.lastErr ?? '없음', tx.lastErr ? t.bad : undefined],
          ]} />
          {active ? <Banner kind="info" text="화면을 켜 둔 채 두세요. 앱이 백그라운드로 가면 iOS가 타이머를 멈춰 송신이 끊기고, 돌아오면 이어서 보냅니다 (마커로 기록)." /> : null}
        </Card>
      ) : null}

      {run.role !== 'tx' || mine.length > 0 ? (
        <Card title="수신 · PDR">
          <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10 }}>
            <Text style={{ fontSize: 40, fontWeight: '700', color: pdrColor, fontVariant: ['tabular-nums'] }}>{p.received ? pct.toFixed(1) : '—'}<Text style={{ fontSize: 18 }}>{p.received ? ' %' : ''}</Text></Text>
            <Text style={{ color: t.sub, fontSize: 14 }}>{p.received} / {p.expected} 수신{p.dupes ? ` · 중복 ${p.dupes}` : ''}{p.extra ? ` · 범위 밖 ${p.extra}` : ''}</Text>
          </View>
          <Text style={{ color: t.sub, fontSize: 11, marginBottom: 6 }}>목표 ≥ 99 % (정상 망) · ≥ 95 % (1 km 멀티홉)</Text>
          <KV rows={[
            ['마지막 수신', last ? `#${last.seq} · ${hhmm(last.rxAt)} (${dur((now - last.rxAt) / 1000)} 전)` : '아직 없음'],
            ['RSSI / SNR', last ? `${last.rssi ?? '—'} dBm · ${last.snr ?? '—'} dB` : '—'],
            ['홉', last ? (last.hops === 0 ? '직접' : last.hops > 0 ? `${last.hops}홉 경유` : '미상') : '—'],
            ['송신 폰과의 거리', last?.distM != null ? fmtDist(last.distM) : '— (양쪽 GPS 필요)'],
            ['최대 거리', mine.some((x) => x.distM != null) ? fmtDist(Math.max(...mine.map((x) => x.distM ?? 0))) : '—'],
            ['기록 창 안 PDR', w.expected ? `${w.received}/${w.expected} = ${(w.pdr * 100).toFixed(1)} % (seq ${w.from}–${w.to})` : '—', w.expected ? (w.pdr >= 0.99 ? t.good : w.pdr >= 0.95 ? t.warn : t.bad) : undefined],
            ['홉 분포 (직접 / 1 / 2)', mine.length ? `${hopMix[0]} / ${hopMix[1]} / ${hopMix[2]}${mine.length - hopMix[0] - hopMix[1] - hopMix[2] ? ` / 미상 ${mine.length - hopMix[0] - hopMix[1] - hopMix[2]}` : ''}` : '—'],
            ['잘린 패킷', partials ? `${partials}개 — 송신 노드 이름이 길어 2청크, 또는 펌웨어에 TX verb 없음` : '0', partials ? t.warn : undefined],
            ['송신→수신 지연 중앙값', latMed !== null ? `${(latMed / 1000).toFixed(1)} s` : '—'],
          ]} />
          {other ? <Text style={{ color: t.warn, fontSize: 11, marginTop: 4 }}>다른 런 ID의 패킷 {other}개가 들어오고 있습니다 — 송신 폰과 런 ID가 다른지 확인하세요.</Text> : null}
          {p.missing.length ? (
            <Accordion title={`누락 seq ${p.missing.length}개`} style={{ marginTop: 10, marginBottom: 0 }}>
              <Text style={{ color: t.sub, fontSize: 12, fontFamily: t.mono, marginTop: 6 }}>{p.missing.join(', ')}</Text>
            </Accordion>
          ) : null}
        </Card>
      ) : null}

      {active && run.role !== 'tx' ? (
        <Card title="마커">
          <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
            <Btn label="릴레이 OFF" small danger onPress={() => mark('relay_off')} />
            <Btn label="릴레이 ON" small ghost onPress={() => mark('relay_on')} />
            <Btn label="복구 확인" small onPress={() => mark('recovered')} />
          </View>
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
            <TextInput value={memo} onChangeText={setMemo} placeholder="메모 (예: 교문 통과)" placeholderTextColor={t.sub}
              style={[st.input, { flex: 1, color: t.ink, backgroundColor: t.bg, borderColor: t.line }]} />
            <Btn label="메모" ghost small onPress={() => { const v = memo.trim(); if (v) { mark('note', v); setMemo(''); } }} />
          </View>
        </Card>
      ) : null}

      <Card title="자가회복">
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10 }}>
          <Text style={{ fontSize: 30, fontWeight: '700', color: rs.meanMs === null ? t.sub : rs.meanMs <= 3000 ? t.good : t.bad, fontVariant: ['tabular-nums'] }}>
            {rs.meanMs === null ? '—' : `${(rs.meanMs / 1000).toFixed(1)} s`}
          </Text>
          <Text style={{ color: t.sub, fontSize: 13 }}>평균{rs.maxMs !== null ? ` · 최대 ${(rs.maxMs / 1000).toFixed(1)} s` : ''} · n={rs.n} · 목표 ≤ 3 s (n=30)</Text>
        </View>
        <Text style={{ color: t.sub, fontSize: 11, marginTop: 4 }}>릴레이 OFF 마커부터 복구 확인 마커(없으면 첫 수신)까지. 마지막 OFF 뒤에 아무것도 없으면 아직 집계하지 않습니다.</Text>
        {mk.length ? (
          <Accordion title={`마커 ${mk.length}개`} style={{ marginTop: 10, marginBottom: 0 }}>
            {mk.slice().reverse().map((m, i) => (
              <Text key={i} style={{ color: t.sub, fontSize: 12, marginTop: 4 }}>{hhmm(m.at)} · {m.kind === 'relay_off' ? '릴레이 OFF' : m.kind === 'relay_on' ? '릴레이 ON' : m.kind === 'recovered' ? '복구 확인' : '메모'}{m.text ? ` — ${m.text}` : ''}</Text>
            ))}
          </Accordion>
        ) : null}
      </Card>
    </>
  );
}

export default function RunScreen() {
  const t = useTheme();
  const now = useNow();
  const runs = useStore((s) => s.runs);
  const activeRunId = useStore((s) => s.activeRunId);
  const rxLog = useStore((s) => s.rxLog);
  const [selected, setSelected] = useState<string | null>(null);
  const shown = activeRunId ?? selected;
  const list = Object.values(runs).sort((a, b) => b.startedAt - a.startedAt);
  return (
    <ScrollView style={{ flex: 1, backgroundColor: t.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 32 }} keyboardShouldPersistTaps="handled">
      <SosBanner />
      {shown && runs[shown] ? <RunView runId={shown} now={now} onBack={() => setSelected(null)} /> : <Setup onStarted={setSelected} />}
      {!shown && list.length ? (
        <Card title={`지난 런 ${list.length}개`}>
          {list.map((r) => {
            const n = rxLog.filter((x) => x.run === r.id).length;
            const p = pdr(r.id, rxLog, r.plan.count);
            return (
              <Pressable key={r.id} onPress={() => setSelected(r.id)} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, borderTopWidth: 1, borderTopColor: t.line }}>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: t.ink, fontWeight: '600', fontFamily: t.mono }}>{r.id} <Text style={{ fontWeight: '400', fontFamily: undefined, color: t.sub, fontSize: 12 }}>{ROLES.find(([x]) => x === r.role)?.[1]}</Text></Text>
                  <Text style={{ color: t.sub, fontSize: 12 }}>{new Date(r.startedAt).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })} · {r.plan.count}개 계획{r.role !== 'tx' ? ` · 수신 ${n}` : ''}{r.note ? ` · ${r.note}` : ''}</Text>
                </View>
                {r.role !== 'tx' ? <Pill text={n ? `${(p.pdr * 100).toFixed(0)} %` : '—'} color={n ? (p.pdr >= 0.99 ? t.good : p.pdr >= 0.95 ? t.warn : t.bad) : undefined} /> : null}
                <Text style={{ color: t.sub }}>›</Text>
              </Pressable>
            );
          })}
        </Card>
      ) : null}
      {!shown ? <Banner kind="info" text="두 폰 시나리오: 송신 폰이 런을 시작하면 게이트웨이/관찰 폰이 같은 런 ID로 '기록 시작'을 누릅니다. 절차는 docs/field-test/RUNBOOK.md." /> : null}
    </ScrollView>
  );
}

const st = StyleSheet.create({
  sub: { fontSize: 12, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.8, marginTop: 12, marginBottom: 8 },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9, fontSize: 15 },
  chip: { borderWidth: 1, borderRadius: 99, paddingHorizontal: 12, paddingVertical: 6 },
});
