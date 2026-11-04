// 앵커 보정 — room positioning (2026-11-04 전언). The user carries the tag node to a spot right
// under each CS anchor; the phone tells the edge router (edged, on the Pi) which anchor the tag is
// under and for how long, the Pi collects the tag's distance reports there, and after all four
// corners it solves one offset per anchor. The phone shows: which anchor, a countdown, how many
// samples were collected, then the offset table and the position error before → after.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRoute } from '@react-navigation/native';
import { useStore } from '../../store/useStore';
import { Banner, Btn, Card, Empty, KV } from '../components/Base';
import { useTheme } from '../theme';
import { Calib, Space, calibClear, calibMark, calibSolve, edgedUrl, expectedDistanceM, getCalib, getSpace } from '../../services/edged';

const DUR_CHOICES = [30, 60, 90, 120];
const POLL_MS = 2000;

export default function AnchorCalibScreen() {
  const t = useTheme();
  const route = useRoute<any>();
  const links = useStore((s) => s.links);
  // The tag: passed from the status tab, else the first connected node that says it is in tag mode.
  const tagFromRoute: string | undefined = route.params?.tag;
  const tagLink = Object.values(links).find((l) => l.state === 'connected' && l.vehicle?.hello?.id === tagFromRoute)
    ?? Object.values(links).find((l) => l.state === 'connected' && l.vehicle?.status?.tag);
  const tag = tagFromRoute ?? tagLink?.vehicle?.hello?.id ?? null;
  const tagOn = !!tagLink?.vehicle?.status?.tag;

  const [space, setSpace] = useState<Space | null>(null);
  const [calib, setCalib] = useState<Calib | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [dur, setDur] = useState(60);
  const [mark, setMark] = useState<{ anchor: string; untilMs: number; n0: number } | null>(null);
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

  // Poll /calib while a mark window is open (and a little after, for the last reports to land).
  const marking = !!mark && now < mark.untilMs + 5000;
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  useEffect(() => {
    if (!marking) { if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; } return; }
    if (!pollRef.current) pollRef.current = setInterval(() => { void refresh(); }, POLL_MS);
    return () => { if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; } };
  }, [marking, refresh]);

  const run = async (what: string, fn: () => Promise<void>) => {
    setBusy(what); setErr('');
    try { await fn(); } catch (e: any) { setErr(e?.message ?? String(e)); } finally { setBusy(null); }
  };
  const startMark = (anchor: string) => run(anchor, async () => {
    if (!tag) throw new Error('태그 노드를 모릅니다 — 상태 탭에서 태그 모드 노드의 "앵커 보정"으로 들어오세요');
    const n0 = calib?.anchors[anchor]?.n ?? 0;
    const { untilMs } = await calibMark(tag, anchor, dur);
    setMark({ anchor, untilMs, n0 });
  });
  const solve = () => run('solve', async () => { setCalib(await calibSolve()); setMark(null); });
  const clear = () => run('clear', async () => { await calibClear(); setMark(null); await refresh(); });

  const anchorIds = space ? Object.keys(space.anchors).sort() : [];
  const doneCount = anchorIds.filter((a) => calib?.anchors[a]?.done).length;
  const allDone = anchorIds.length > 0 && doneCount === anchorIds.length;
  const leftS = mark ? Math.max(0, Math.ceil((mark.untilMs - now) / 1000)) : 0;
  const gained = mark ? Math.max(0, (calib?.anchors[mark.anchor]?.n ?? 0) - mark.n0) : 0;
  const fmtM = (v: number | null) => (v === null ? '—' : `${v.toFixed(2)} m`);

  return (
    <ScrollView style={{ flex: 1, backgroundColor: t.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 32 }}>
      <Card title="앵커 보정 (방 측위)">
        <Text style={{ color: t.sub, fontSize: 12, lineHeight: 18 }}>
          태그를 들고 각 앵커 바로 아래에 서서 그 앵커 버튼을 누르세요. 그동안 엣지 라우터가 태그의 거리 보고를 모읍니다. 네 모서리를 다 돌면 [보정 계산]이 앵커별 오프셋을 구해 적용합니다.{'\n'}
          <Text style={{ fontWeight: '700' }}>태그는 가슴 높이(1.5 m)로 드세요</Text> — 다른 높이면 정답 거리가 틀어집니다. 한 바퀴가 약 1분이라 앵커당 60~90초가 안전합니다.
        </Text>
        <KV rows={[
          ['태그 노드', tag ? `${tag}${tagOn ? ' · 태그 모드 켜짐' : tagLink ? ' · 태그 모드 꺼짐 (상태 탭에서 켜세요)' : ' · 연결 안 됨'}` : '모름', tag && tagOn ? t.good : t.warn],
          ['엣지 라우터', edgedUrl() || '(설정에서 주소 입력)'],
          ['방', space ? `${space.w ?? '?'} × ${space.h ?? '?'} m · 앵커 높이 ${space.anchorZ ?? '?'} m · 태그 높이 ${space.tagZ ?? '?'} m` : '—'],
        ]} />
        {err ? <Banner kind="alert" text={err} /> : null}
      </Card>

      <Card title={`앵커 아래에서 수집 · ${doneCount}/${anchorIds.length || '?'} 완료`}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 10 }}>
          <Text style={{ color: t.sub, fontSize: 12, flex: 1 }}>앵커당 수집 시간</Text>
          {DUR_CHOICES.map((d) => <Btn key={d} label={`${d}s`} small ghost={dur !== d} onPress={() => setDur(d)} />)}
        </View>
        {!space ? <Empty text={err ? '엣지 라우터에 닿지 않습니다' : '방 정보(GET /space) 불러오는 중…'} /> : anchorIds.length === 0 ? <Empty text="엣지 라우터에 앵커가 없습니다 (/space.anchors 비어 있음)" /> : (
          <View style={{ gap: 8 }}>
            {anchorIds.map((a) => {
              const c = calib?.anchors[a];
              const active = mark?.anchor === a && now < mark.untilMs;
              const xy = space.anchors[a];
              return (
                <Pressable key={a} disabled={!!busy || marking} onPress={() => void startMark(a)}
                  style={[st.anchor, { borderColor: active ? t.accent : c?.done ? t.good : t.line, backgroundColor: t.card, opacity: busy || (marking && !active) ? 0.6 : 1 }]}>
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: t.ink, fontWeight: '700', fontSize: 16 }}>{a} <Text style={{ color: t.sub, fontWeight: '400', fontSize: 12 }}>({xy[0]}, {xy[1]})</Text></Text>
                    <Text style={{ color: t.sub, fontSize: 12 }}>
                      {active ? `수집 중 · ${leftS} s 남음 · 이번에 ${gained}개` : c ? `${c.n}개 수집${c.done ? ' · 완료' : ''}${c.offsetCm !== null ? ` · 오프셋 ${c.offsetCm} cm` : ''}` : '아직 없음'}
                    </Text>
                  </View>
                  <Text style={{ fontSize: 22, color: active ? t.accent : c?.done ? t.good : t.sub }}>{active ? '⏱' : c?.done ? '✓' : '▶'}</Text>
                </Pressable>
              );
            })}
          </View>
        )}
        {mark && now >= mark.untilMs && now < mark.untilMs + 5000 ? <Text style={{ color: t.sub, fontSize: 12, marginTop: 8 }}>{mark.anchor} 수집 창 끝 · 마지막 보고 기다리는 중…</Text> : null}
        {mark && space && anchorIds.length ? (
          <View style={{ marginTop: 10 }}>
            <Text style={{ color: t.sub, fontSize: 11 }}>{mark.anchor} 아래에서의 정답 거리 (앱 계산, 참고용): {anchorIds.map((b) => `${b} ${fmtM(expectedDistanceM(space, mark.anchor, b))}`).join(' · ')}</Text>
          </View>
        ) : null}
      </Card>

      <Card title="보정 계산">
        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
          <Btn label={busy === 'solve' ? '계산 중…' : '보정 계산 (POST /calib/solve)'} disabled={!!busy || marking || doneCount === 0} onPress={() => void solve()} />
          <Btn label="새로고침" ghost small disabled={!!busy} onPress={() => void refresh(true)} />
          <Btn label="처음부터" ghost small danger disabled={!!busy || marking} onPress={() => void clear()} />
        </View>
        {!allDone && anchorIds.length ? <Text style={{ color: t.warn, fontSize: 12, marginTop: 8 }}>{anchorIds.length - doneCount}곳이 아직 안 모였습니다. 부분 계산도 되지만 네 모서리를 다 도는 편이 정확합니다.</Text> : null}
        {calib && (calib.solved || calib.errBeforeM !== null) ? (
          <View style={{ marginTop: 10 }}>
            <KV rows={[
              ['위치 오차', `${fmtM(calib.errBeforeM)} → ${fmtM(calib.errAfterM)}`, calib.errAfterM !== null && calib.errBeforeM !== null ? (calib.errAfterM < calib.errBeforeM ? t.good : t.bad) : undefined],
              ...anchorIds.map((a) => [`${a} 오프셋`, calib.anchors[a]?.offsetCm !== null && calib.anchors[a]?.offsetCm !== undefined ? `${calib.anchors[a]!.offsetCm} cm (${calib.anchors[a]!.n}개)` : '—'] as [string, string]),
            ]} />
          </View>
        ) : null}
        {calib?.raw && (Object.keys(calib.anchors).length === 0 || calib.errBeforeM === null) ? (
          <Text style={{ color: t.sub, fontSize: 10, fontFamily: t.mono, marginTop: 8 }} numberOfLines={12}>원문: {JSON.stringify(calib.raw).slice(0, 600)}</Text>
        ) : null}
      </Card>
    </ScrollView>
  );
}

const st = StyleSheet.create({
  anchor: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1.5, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12 },
});
