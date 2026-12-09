// 앵커 보정 — room positioning (2026-11-04 전언, edged shape from BLE_6_lora_combo PR #12). The
// user carries the tag node to a spot right under each CS anchor; the phone tells the edge router
// (edged, on the Pi) which anchor the tag is under and for how long, the Pi collects the tag's
// distance reports there, and after enough corners it solves one offset per anchor. The phone
// shows: which anchor, a countdown, how many samples were collected, then the offset table and
// the position error before → after. A second mode, anchor auto-calibration, needs no standing:
// the Pi watches the tag's ordinary rounds for N s and solves a per-anchor bias common to all tags.
// Since BLE_6_lora_combo #15/#16 a spot can also be a room coordinate (x, y) typed by the user —
// edged then fits the tag's range model (k, c) as well and reports a leave-one-station-out error.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useRoute } from '@react-navigation/native';
import { useStore } from '../../store/useStore';
import { Banner, Btn, Card, Empty, KV } from '../components/Base';
import { useTheme, hhmm } from '../theme';
import { Calib, MarkWhere, Space, calibAuto, calibClear, calibMark, calibSolve, edgedUrl, expectedDistanceFromM, getCalib, getSpace, insideRoom, stationKey } from '../../services/edged';

const DUR_CHOICES = [30, 60, 90, 120];
const AUTO_CHOICES = [60, 300, 600, 1800];
const POLL_MS = 2000;
const AUTO_RMS_BAD_M = 0.5; // residual after the per-anchor bias above this: the model does not explain the pairs
const LOSO_BAD_M = 1.0; // leave-one-station-out error above this: the fit does not generalise to a spot it did not see

export default function AnchorCalibScreen() {
  const t = useTheme();
  const route = useRoute<any>();
  const links = useStore((s) => s.links);
  // The tag: passed from the status tab, else the first connected node that says it is a tag.
  const tagFromRoute: string | undefined = route.params?.tag;
  const isTag = (l: any) => l.state === 'connected' && (l.vehicle?.status?.tag || l.vehicle?.status?.csmode === 'tag' || l.vehicle?.hello?.csmode === 'tag' || l.vehicle?.hello?.cs === 'track'); // track build (PR #23) is a tag too
  const tagLink = Object.values(links).find((l) => l.state === 'connected' && l.vehicle?.hello?.id === tagFromRoute) ?? Object.values(links).find(isTag);
  const tag = tagFromRoute ?? tagLink?.vehicle?.hello?.id ?? null;
  const tagOn = !!tagLink && isTag(tagLink);

  const [space, setSpace] = useState<Space | null>(null);
  const [calib, setCalib] = useState<Calib | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [dur, setDur] = useState(60);
  const [autoDur, setAutoDur] = useState(300);
  const [xIn, setXIn] = useState(''); // "내 좌표" — a spot in room metres, #15/#16
  const [yIn, setYIn] = useState('');
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 500); return () => clearInterval(i); }, []);

  const refresh = useCallback(async (withSpace = false) => {
    try {
      if (withSpace || !space) setSpace(await getSpace());
      setCalib(await getCalib());
      setErr('');
    } catch (e: any) { setErr(e?.message ?? String(e)); }
  }, [space]);
  useEffect(() => { void refresh(true); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Opened before Tailscale was on (2026-11-04: "별거 없는데"): keep trying /space every 5 s until it loads.
  useEffect(() => {
    if (space) return;
    const i = setInterval(() => { void refresh(true); }, 5000);
    return () => clearInterval(i);
  }, [space, refresh]);

  // The Pi is the source of truth for the open window (active) and the auto run (auto.left_s);
  // poll while either is running, and a little after, for the last reports to land.
  const active = calib?.active && now < calib.active.untilMs ? calib.active : null;
  const autoRunning = (calib?.auto?.leftS ?? 0) > 0;
  const [tailUntil, setTailUntil] = useState(0);
  useEffect(() => { if (active) setTailUntil(active.untilMs + 6000); }, [active?.untilMs]); // eslint-disable-line react-hooks/exhaustive-deps
  const polling = !!active || autoRunning || now < tailUntil;
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  useEffect(() => {
    if (!polling) { if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; } return; }
    if (!pollRef.current) pollRef.current = setInterval(() => { void refresh(); }, POLL_MS);
    return () => { if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; } };
  }, [polling, refresh]);

  const run = async (what: string, fn: () => Promise<void>) => {
    setBusy(what); setErr('');
    try { await fn(); } catch (e: any) { setErr(e?.message ?? String(e)); } finally { setBusy(null); }
  };
  const startMark = (where: MarkWhere) => run(stationKey(where), async () => {
    if (!tag) throw new Error('태그 노드를 모릅니다 — 상태 탭에서 태그 노드의 "앵커 보정"으로 들어오세요');
    await calibMark(tag, where, dur);
    await refresh();
  });
  // Coordinate spot: parse the two fields, check against the room size before asking edged (its 400 says the same).
  const xy = { x: Number(xIn.trim().replace(',', '.')), y: Number(yIn.trim().replace(',', '.')) };
  const xyOk = xIn.trim() !== '' && yIn.trim() !== '' && Number.isFinite(xy.x) && Number.isFinite(xy.y);
  const xyInside = xyOk && insideRoom(space, xy.x, xy.y);
  const startXY = () => startMark({ x: Math.round(xy.x * 100) / 100, y: Math.round(xy.y * 100) / 100 });
  const solve = () => run('solve', async () => { setCalib(await calibSolve()); });
  const startAuto = () => run('auto', async () => { await calibAuto(autoDur); await refresh(); });
  const solveAuto = () => run('solveauto', async () => { setCalib(await calibSolve('auto')); });
  const clear = (bias = false) => run(bias ? 'clearbias' : 'clear', async () => { await calibClear({ tag, bias }); await refresh(); });

  const anchorIds = space ? Object.keys(space.anchors).sort() : [];
  // Stations: every anchor (buttons), plus coordinate spots edged already holds ("2.41,1.69" keys).
  const stationIds = Array.from(new Set([...anchorIds, ...Object.keys(calib?.stations ?? {})])).sort();
  const spotIds = stationIds.filter((a) => !anchorIds.includes(a) && !(space?.anchors[a]));
  const doneCount = stationIds.filter((a) => calib?.stations[a]?.done).length;
  const usable = stationIds.filter((a) => (calib?.stations[a]?.anchors ?? 0) >= 3).length; // solve needs ≥ 2 of these
  const leftS = active ? Math.max(0, Math.ceil((active.untilMs - now) / 1000)) : 0;
  const fmtM = (v: number | null) => (v === null ? '—' : `${v.toFixed(2)} m`);
  // Where the tag stands for the open window, in room metres: edged's x/y, else the anchor's position.
  const activeAt: [number, number] | null = active ? (active.x !== null && active.y !== null ? [active.x, active.y] : active.anchor && space?.anchors[active.anchor] ? space.anchors[active.anchor] : null) : null;
  const stationLabel = (a: string) => { const c = calib?.stations[a]; return c && c.x !== null && c.y !== null && !space?.anchors[a] ? `(${c.x}, ${c.y})` : a; };
  const stationInfo = (a: string, isActive: boolean) => {
    const c = calib?.stations[a];
    return isActive ? `수집 중 · ${leftS} s 남음 · ${c?.n ?? 0}개 (앵커 ${c?.anchors ?? 0}개 잡힘)` : c ? `${c.n}개 수집 · 앵커 ${c.anchors}개 잡힘${c.done ? ' · 완료' : ''}${c.anchors < 3 && c.n > 0 ? ' · 3개 미만이라 계산에 못 씀' : ''}` : '아직 없음';
  };
  const r = calib?.result ?? null;
  const offsets = r?.offsetCm && Object.keys(r.offsetCm).length ? r.offsetCm : calib?.offsetCm ?? {};
  const autoRes = calib?.auto?.result ?? null;
  const bias = calib?.auto?.result?.biasCm && Object.keys(calib.auto.result.biasCm).length ? calib.auto.result.biasCm : calib?.biasCm ?? {};

  return (
    <ScrollView style={{ flex: 1, backgroundColor: t.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 32 }}>
      <Card title="앵커 보정 (방 측위)">
        <Text style={{ color: t.sub, fontSize: 12, lineHeight: 18 }}>
          태그를 들고 각 앵커 바로 아래에 서서 그 앵커 버튼을 누르세요. 그동안 엣지 라우터가 태그의 거리 보고를 모읍니다. 앵커 3개 이상이 잡힌 지점이 2곳 이상 모이면 [보정 계산]이 앵커별 오프셋을 구해 적용합니다.{'\n'}
          <Text style={{ fontWeight: '700' }}>태그는 가슴 높이(1.5 m)로 드세요</Text> — 다른 높이면 정답 거리가 틀어집니다. 한 바퀴가 약 1분이라 앵커당 60~90초가 안전합니다.{'\n'}
          앵커 아래가 아니어도 됩니다: 방 좌표(x, y)를 알면 [내 좌표]로 그 자리에서 수집하세요. 지점은 2곳 이상, 되도록 <Text style={{ fontWeight: '700' }}>방 안쪽 2곳 + 코너 1~2곳</Text>.
        </Text>
        <KV rows={[
          ['태그 노드', tag ? `${tag}${tagOn ? ' · 태그 역할' : tagLink ? ' · 태그 역할 아님 (상태 탭 CS 역할 → 태그)' : ' · 연결 안 됨'}${calib?.tag && calib.tag !== tag ? ` · 엣지 라우터는 ${calib.tag} 기준` : ''}` : calib?.tag ? `${calib.tag} (엣지 라우터 기준)` : '모름', tag && tagOn ? t.good : t.warn],
          ['엣지 라우터', edgedUrl() || '(설정에서 주소 입력)'],
          ['방', space ? `${space.w ?? '?'} × ${space.h ?? '?'} m · 앵커 높이 ${space.anchorZ ?? '?'} m · 태그 높이 ${space.tagZ ?? '?'} m` : '—'],
          ['거리 모델 (태그)', calib ? (calib.rangeModel ? `k ${calib.rangeModel.k} · c ${calib.rangeModel.c} m (참값 ≈ k × 측정 + c)` : '없음 (보정 전)') : '—'],
        ]} />
        {err ? <Banner kind="alert" text={err} /> : null}
        {!space ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 8 }}>
            <Text style={{ color: t.warn, fontSize: 12, flex: 1 }}>{err ? '엣지 라우터에 닿지 않습니다. 폰에서 Tailscale을 켜면 5초 안에 자동으로 다시 읽습니다.' : '엣지 라우터에서 방 정보를 읽는 중…'}</Text>
            <Btn label="다시 연결" small onPress={() => void refresh(true)} />
          </View>
        ) : null}
      </Card>

      <Card title={`앵커 아래에서 수집 · ${doneCount}/${stationIds.length || '?'} 완료 · 계산 가능 지점 ${usable}`}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 10 }}>
          <Text style={{ color: t.sub, fontSize: 12, flex: 1 }}>앵커당 수집 시간</Text>
          {DUR_CHOICES.map((d) => <Btn key={d} label={`${d}s`} small ghost={dur !== d} onPress={() => setDur(d)} />)}
        </View>
        {!space ? <Empty text={err ? '엣지 라우터에 닿지 않습니다' : '방 정보(GET /space) 불러오는 중…'} /> : stationIds.length === 0 ? <Empty text="엣지 라우터에 앵커가 없습니다 (/space.anchors 비어 있음)" /> : (
          <View style={{ gap: 8 }}>
            {anchorIds.map((a) => {
              const c = calib?.stations[a];
              const isActive = active?.station === a;
              const axy = space.anchors[a];
              return (
                <Pressable key={a} disabled={!!busy || !!active} onPress={() => void startMark({ anchor: a })}
                  style={[st.anchor, { borderColor: isActive ? t.accent : c?.done ? t.good : t.line, backgroundColor: t.card, opacity: busy || (active && !isActive) ? 0.6 : 1 }]}>
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: t.ink, fontWeight: '700', fontSize: 16 }}>{a} {axy ? <Text style={{ color: t.sub, fontWeight: '400', fontSize: 12 }}>({axy[0]}, {axy[1]})</Text> : null}</Text>
                    <Text style={{ color: t.sub, fontSize: 12 }}>{stationInfo(a, isActive)}{!isActive && offsets[a] !== undefined ? ` · 오프셋 ${offsets[a]} cm` : ''}</Text>
                  </View>
                  <Text style={{ fontSize: 22, color: isActive ? t.accent : c?.done ? t.good : t.sub }}>{isActive ? '⏱' : c?.done ? '✓' : '▶'}</Text>
                </Pressable>
              );
            })}
            {/* 내 좌표: a spot anywhere in the room (#15/#16). The same mark window, keyed "x,y" on the Pi. */}
            <View style={[st.anchor, { borderColor: active && active.anchor === null ? t.accent : t.line, backgroundColor: t.card, flexDirection: 'column', alignItems: 'stretch', gap: 6 }]}>
              <Text style={{ color: t.ink, fontWeight: '700', fontSize: 16 }}>내 좌표 <Text style={{ color: t.sub, fontWeight: '400', fontSize: 12 }}>(x, y) m · 방 안쪽 0..{space.w ?? '?'} × 0..{space.h ?? '?'}</Text></Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <TextInput value={xIn} onChangeText={setXIn} placeholder="x" placeholderTextColor={t.sub} keyboardType="decimal-pad" editable={!busy && !active}
                  style={[st.input, { color: t.ink, backgroundColor: t.bg, borderColor: xIn && !(Number.isFinite(xy.x) && (space.w === null || (xy.x >= 0 && xy.x <= space.w))) ? t.bad : t.line, fontFamily: t.mono }]} />
                <TextInput value={yIn} onChangeText={setYIn} placeholder="y" placeholderTextColor={t.sub} keyboardType="decimal-pad" editable={!busy && !active}
                  style={[st.input, { color: t.ink, backgroundColor: t.bg, borderColor: yIn && !(Number.isFinite(xy.y) && (space.h === null || (xy.y >= 0 && xy.y <= space.h))) ? t.bad : t.line, fontFamily: t.mono }]} />
                <Btn label={busy === stationKey({ x: xy.x, y: xy.y }) ? '시작 중…' : '시작'} small disabled={!!busy || !!active || !xyInside} onPress={() => void startXY()} />
              </View>
              <Text style={{ color: xyOk && !xyInside ? t.bad : t.sub, fontSize: 12 }}>
                {xyOk && !xyInside ? '방 밖입니다 — x, y는 방 안쪽이어야 합니다' : xyOk && space.anchors && anchorIds.length ? `이 자리의 정답 거리 (참고): ${anchorIds.map((b) => `${b} ${fmtM(expectedDistanceFromM(space, [xy.x, xy.y], b))}`).join(' · ')}` : '원점은 앵커 ' + (anchorIds.find((a) => space.anchors[a]?.[0] === 0 && space.anchors[a]?.[1] === 0) ?? '(0, 0)') + ' 자리, x는 가로·y는 세로 (m). 줄자로 재서 넣으세요.'}
              </Text>
            </View>
            {spotIds.map((a) => {
              const c = calib?.stations[a];
              const isActive = active?.station === a;
              return (
                <View key={a} style={[st.anchor, { borderColor: isActive ? t.accent : c?.done ? t.good : t.line, backgroundColor: t.card, opacity: active && !isActive ? 0.6 : 1 }]}>
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: t.ink, fontWeight: '700', fontSize: 16 }}>좌표 지점 <Text style={{ color: t.sub, fontWeight: '400', fontSize: 12 }}>{stationLabel(a)}</Text></Text>
                    <Text style={{ color: t.sub, fontSize: 12 }}>{stationInfo(a, isActive)}</Text>
                  </View>
                  <Text style={{ fontSize: 22, color: isActive ? t.accent : c?.done ? t.good : t.sub }}>{isActive ? '⏱' : c?.done ? '✓' : '·'}</Text>
                </View>
              );
            })}
          </View>
        )}
        {!active && now < tailUntil ? <Text style={{ color: t.sub, fontSize: 12, marginTop: 8 }}>수집 창 끝 · 마지막 보고 기다리는 중…</Text> : null}
        {active && activeAt && space && anchorIds.length ? (
          <Text style={{ color: t.sub, fontSize: 11, marginTop: 10 }}>{active.anchor ? `${active.anchor} 아래` : `(${activeAt[0]}, ${activeAt[1]})`}에서의 정답 거리 (앱 계산, 참고용): {anchorIds.map((b) => `${b} ${fmtM(expectedDistanceFromM(space, activeAt, b))}`).join(' · ')}</Text>
        ) : null}
      </Card>

      <Card title="보정 계산 (서서 하는 보정)">
        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
          <Btn label={busy === 'solve' ? '계산 중…' : '보정 계산'} disabled={!!busy || !!active || usable === 0} onPress={() => void solve()} />
          <Btn label="새로고침" ghost small disabled={!!busy} onPress={() => void refresh(true)} />
          <Btn label={busy === 'clear' ? '지우는 중…' : '처음부터'} ghost small danger disabled={!!busy || !!active} onPress={() => void clear(false)} />
          <Btn label={busy === 'clearbias' ? '지우는 중…' : '앵커 bias까지 초기화'} ghost small danger disabled={!!busy || !!active || autoRunning} onPress={() => void clear(true)} />
        </View>
        {usable < 2 ? <Text style={{ color: t.warn, fontSize: 12, marginTop: 8 }}>앵커 3개 이상이 잡힌 지점이 {usable}곳 — 2곳 이상이어야 계산됩니다 (1곳이면 400).</Text>
          : doneCount < stationIds.length ? <Text style={{ color: t.sub, fontSize: 12, marginTop: 8 }}>{stationIds.length - doneCount}곳이 아직 안 모였습니다. 지금도 계산되지만 네 모서리를 다 도는 편이 정확합니다.</Text> : null}
        {r ? (
          <View style={{ marginTop: 10 }}>
            <KV rows={[
              ['위치 오차', `${fmtM(r.errBeforeM)} → ${fmtM(r.errAfterM)}`, r.errAfterM !== null && r.errBeforeM !== null ? (r.errAfterM < r.errBeforeM ? t.good : t.bad) : undefined],
              ['표본 · 지점', `${r.samples}개 · ${r.stationsUsed.length}곳${r.stationsUsed.length ? ` (${r.stationsUsed.join(' ')})` : ''}${r.tag ? ` · 태그 ${r.tag}` : ''}${r.ts ? ` · ${hhmm(r.ts > 1e12 ? r.ts : r.ts * 1000)}` : ''}`],
              // #15/#16: the leave-one-station-out error is the honest number — err_after fits the same spots it was solved from.
              ['한 지점 빼고 예측 (LOSO)', r.losoErrM === null ? '— (지점이 적거나 옛 edged)' : `${fmtM(r.losoErrM)}${r.errAfterM !== null && r.losoErrM > r.errAfterM * 2 && r.losoErrM > LOSO_BAD_M ? ' · 보정 후 오차보다 훨씬 큼 = 과적합 의심, 지점을 더 모으세요' : ''}`, r.losoErrM === null ? undefined : r.losoErrM > LOSO_BAD_M ? t.bad : t.good],
              ['적용', `${r.model ? `거리 모델 k ${r.model.k} · c ${r.model.c} m` : '거리 모델 없음'}${r.scaleUsed !== null ? ` · 배율 ${r.scaleUsed ? '사용' : '안 씀'}` : ''}${r.offsetsUsed !== null ? ` · 앵커 오프셋 ${r.offsetsUsed ? '사용' : '안 씀'}` : ''}`],
              ...stationIds.map((a) => [`${a} 오프셋`, offsets[a] !== undefined ? `${offsets[a]} cm${r.samplesByAnchor[a] !== undefined ? ` (표본 ${r.samplesByAnchor[a]}개)` : ''}` : '—'] as [string, string]),
            ]} />
          </View>
        ) : Object.keys(offsets).length ? <KV rows={stationIds.map((a) => [`${a} 오프셋 (현재)`, offsets[a] !== undefined ? `${offsets[a]} cm` : '—'] as [string, string])} /> : null}
      </Card>

      <Card title="앵커 자동 보정 (서지 않고)">
        <Text style={{ color: t.sub, fontSize: 12, lineHeight: 18, marginBottom: 8 }}>
          태그가 평소처럼 한 바퀴씩 도는 동안 엣지 라우터가 앵커 쌍을 모아 모든 태그에 공통인 앵커별 bias를 구합니다. 시간이 끝나면 [자동 보정 계산].
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 8, flexWrap: 'wrap' }}>
          <Text style={{ color: t.sub, fontSize: 12, flex: 1 }}>수집 시간</Text>
          {AUTO_CHOICES.map((d) => <Btn key={d} label={d >= 60 ? `${d / 60}분` : `${d}s`} small ghost={autoDur !== d} onPress={() => setAutoDur(d)} />)}
        </View>
        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
          <Btn label={autoRunning ? `수집 중 · ${calib!.auto!.leftS} s 남음 · 쌍 ${calib!.auto!.pairs}` : busy === 'auto' ? '시작 중…' : '자동 수집 시작'} disabled={!!busy || autoRunning} onPress={() => void startAuto()} />
          <Btn label={busy === 'solveauto' ? '계산 중…' : '자동 보정 계산'} ghost disabled={!!busy || autoRunning || !(calib?.auto?.pairs ?? 0)} onPress={() => void solveAuto()} />
        </View>
        {calib?.auto && !autoRunning && calib.auto.pairs > 0 && !calib.auto.result ? <Text style={{ color: t.sub, fontSize: 12, marginTop: 8 }}>쌍 {calib.auto.pairs}개 모임 · 계산 대기</Text> : null}
        {calib?.auto?.result?.error ? <Banner kind="alert" text={`자동 보정: ${calib.auto.result.error}`} /> : null}
        {autoRes ? (
          <View style={{ marginTop: 8 }}>
            {autoRes.rmsAfterM !== null && autoRes.rmsAfterM > AUTO_RMS_BAD_M ? <Banner kind="alert" text={`보정 후 RMS ${autoRes.rmsAfterM.toFixed(2)} m — 앵커별 bias로는 설명이 안 됩니다. 앵커 위치/높이, 안테나, 반사 경로를 의심하세요.`} /> : null}
            <KV rows={[
              ['쌍별 오차 RMS', `${fmtM(autoRes.rmsBeforeM)} → ${fmtM(autoRes.rmsAfterM)}`, autoRes.rmsAfterM !== null ? (autoRes.rmsAfterM > AUTO_RMS_BAD_M ? t.bad : t.good) : undefined],
              ...Object.keys(bias).sort().map((a) => [`${a} bias`, `${bias[a]} cm`] as [string, string]),
              ...Object.keys(autoRes.errM).sort().map((k) => [`${k} 오차`, `${fmtM(autoRes.errM[k])} → ${fmtM(autoRes.residM[k] ?? null)}`, autoRes.residM[k] !== undefined && autoRes.residM[k] > AUTO_RMS_BAD_M ? t.bad : undefined] as [string, string, string | undefined]),
            ]} />
          </View>
        ) : Object.keys(bias).length ? <View style={{ marginTop: 8 }}><KV rows={Object.keys(bias).sort().map((a) => [`${a} bias`, `${bias[a]} cm`] as [string, string])} /></View> : null}
      </Card>
    </ScrollView>
  );
}

const st = StyleSheet.create({
  anchor: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1.5, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12 },
  input: { flex: 1, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, fontSize: 15 },
});
