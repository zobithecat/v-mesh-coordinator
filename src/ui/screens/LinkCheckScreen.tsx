// 링크 점검 — PROTOCOL §10 v1.26 / BLE v1.5 `PING <dst> [n] [cadence]`: before a walk, two
// nodes at their intended spots exchange addressed PINGs and both phones read the per-seq
// table. A hop without ≥ 10 dB of margin both ways is not a hop.
import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useStore } from '../../store/useStore';
import { Banner, Btn, Card, Empty, KV } from '../components/Base';
import { useTheme, hhmm } from '../theme';
import { connections } from '../../ble/connection';
import { VehicleLink } from '../../ble/vehicleLink';

const MARGIN_RSSI = -100; // ≈ 10 dB over SF9's limit at BW125 (PROTOCOL §10 v1.26)
const MARGIN_SNR = 0;

const median = (xs: number[]) => { if (!xs.length) return null; const s = xs.slice().sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };

export default function LinkCheckScreen() {
  const t = useTheme();
  const links = useStore((s) => s.links);
  const devices = useStore((s) => s.devices);
  const nodes = useStore((s) => s.nodes);
  const connected = useMemo(() => Object.values(links).filter((l) => l.state === 'connected' && l.kind === 'vehicle'), [links]);
  const [via, setVia] = useState<string | null>(null);
  const [dst, setDst] = useState('');
  const [n, setN] = useState('10');
  const [cad, setCad] = useState('10');
  const [err, setErr] = useState('');
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(i); }, []);
  const target = connected.find((l) => l.deviceId === via) ?? connected[0] ?? null;
  const self = target?.vehicle?.hello?.id ?? null;
  const proto = parseFloat(String(target?.vehicle?.hello?.proto ?? '0'));
  const rng = target?.vehicle?.rng ?? null;
  const cmdErr = target?.vehicle?.lastCmdErr;
  const candidates = Object.values(nodes).filter((x) => x.id !== self).sort((a, b) => (a.online === b.online ? b.lastSeen - a.lastSeen : a.online ? -1 : 1)).slice(0, 12);

  const start = async () => {
    if (!target) return;
    const d = dst.trim().toUpperCase();
    if (!/^[A-Z][0-9A-F]{2}$/.test(d)) { setErr('상대 노드 id (예: P51)'); return; }
    setErr('');
    const link = connections.link(target.deviceId);
    if (!(link instanceof VehicleLink)) { setErr('마스크 노드/페이저 링크에서만'); return; }
    try { await link.startLinkCheck(d, Math.max(1, Math.min(100, Number(n) || 10)), Math.max(5, Number(cad) || 10)); }
    catch (e: any) { setErr(e?.message ?? String(e)); }
  };
  const stop = async () => { const link = connections.link(target?.deviceId ?? ''); if (link instanceof VehicleLink) await link.stopLinkCheck(); };
  // Link monitor: PING every `cad` s until 중지 (the app chains 30-seq node tests; a BLE drop resumes on hello).
  const startMon = async () => {
    if (!target) return;
    const d = dst.trim().toUpperCase();
    if (!/^[A-Z][0-9A-F]{2}$/.test(d)) { setErr('감시할 노드 id (예: P51)'); return; }
    setErr('');
    const link = connections.link(target.deviceId);
    if (!(link instanceof VehicleLink)) { setErr('마스크 노드/페이저 링크에서만'); return; }
    try { await link.startMonitor(d, Math.max(5, Number(cad) || 10)); }
    catch (e: any) { setErr(e?.message ?? String(e)); }
  };
  const mon = rng?.monitor ?? null;

  const rows = rng?.rows ?? [];
  const okAll = rows.filter((r) => r.ok);
  // No row for longer than the node could possibly take (first row ≤ cadence + 12 s deadline,
  // every later row ≤ one cadence) means the node is not emitting t:"rng" — say so instead of
  // showing "진행 중" forever. The node's own test may still be running; 중지 sends PING stop.
  const cadMs = (mon && rng?.running ? mon.cadenceS : Math.max(5, Number(cad) || 10)) * 1000;
  const lastRowAt = rows.length ? Math.max(...rows.map((r) => r.at)) : rng?.startedAt ?? 0;
  const stalled = !!rng?.running && now - lastRowAt > cadMs + 30_000;
  const running = !!rng?.running && !stalled;
  const monitoring = running && !!mon;
  const elapsedS = rng ? Math.max(0, Math.round((now - rng.startedAt) / 1000)) : 0;
  const mmss = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
  const recent = rows.slice(-20); // the verdict follows the last 20 rows when monitoring (an hour-old median says nothing about now)
  const vrows = mon ? recent : rows;
  const ok = vrows.filter((r) => r.ok);
  const here = { rssi: median(ok.map((r) => r.rssi).filter((x): x is number => x !== null)), snr: median(ok.map((r) => r.snr).filter((x): x is number => x !== null)) };
  const there = { rssi: median(ok.map((r) => r.prssi).filter((x): x is number => x !== null)), snr: median(ok.map((r) => r.psnr).filter((x): x is number => x !== null)) };
  const verdict = (m: { rssi: number | null; snr: number | null }) => (m.rssi === null ? null : m.rssi >= MARGIN_RSSI && (m.snr === null || m.snr >= MARGIN_SNR));
  const vHere = verdict(here); const vThere = verdict(there);
  // SX1262 RSSI saturates near 0 dBm: radios on one desk at +22 dBm read −1 … −10 dBm. A pass
  // there says nothing about the link — the verdict only means something at the install spots.
  const saturated = (here.rssi !== null && here.rssi > -30) || (there.rssi !== null && there.rssi > -30);
  const direct = ok.filter((r) => r.hops === 0).length;
  // Relays without a §6 grid slot re-send every frame the instant they hear it; two of them
  // collide on every forward (2026-10-13 field, 2026-10-14 bench: 3/10 misses with dup 57 / ok 64).
  const unslotted = Object.values(links).filter((l) => l.state === 'connected' && l.vehicle?.hello?.relay && l.vehicle.hello.slot == null)
    .map((l) => l.vehicle!.hello!.id);

  return (
    <ScrollView style={{ flex: 1, backgroundColor: t.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 32 }} keyboardShouldPersistTaps="handled">
      <Card title="링크 점검 (PING ↔ PONG)">
        <Text style={{ color: t.sub, fontSize: 12, lineHeight: 18 }}>
          두 노드를 설치할 자리에 두고 주소지정 PING을 보냅니다. PONG이 양방향 RSSI/SNR을 실어 오므로 한 번에 두 방향 마진이 나옵니다. 기준: 양쪽 모두 −100 dBm 이상·SNR 0 dB 이상이면 홉으로 인정. 걷기 전에 하고, 안 되면 릴레이 자리를 옮기세요.
        </Text>
        {connected.length === 0 ? <Empty text="연결된 마스크 노드/페이저가 없습니다" /> : (
          <>
            <Text style={[st.sub, { color: t.sub }]}>내 노드</Text>
            <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
              {connected.map((l) => (
                <Pressable key={l.deviceId} onPress={() => setVia(l.deviceId)} style={[st.chip, { borderColor: target?.deviceId === l.deviceId ? t.accent : t.line, backgroundColor: t.card }]}>
                  <Text style={{ fontSize: 12, color: target?.deviceId === l.deviceId ? t.accent : t.sub }}>{devices[l.deviceId]?.name ?? l.name}</Text>
                </Pressable>
              ))}
            </View>
            <Text style={[st.sub, { color: t.sub }]}>상대 노드</Text>
            <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
              <TextInput value={dst} onChangeText={(v) => { setDst(v.toUpperCase()); setErr(''); }} maxLength={3} autoCapitalize="characters" placeholder="P51" placeholderTextColor={t.sub}
                style={[st.input, { width: 90, color: t.ink, backgroundColor: t.bg, borderColor: t.line, fontFamily: t.mono, textAlign: 'center' }]} />
              <View style={{ flex: 1, flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
                {candidates.map((x) => (
                  <Pressable key={x.id} onPress={() => setDst(x.id)} style={[st.chip, { borderColor: dst === x.id ? t.accent : t.line, backgroundColor: t.card }]}>
                    <Text style={{ fontSize: 12, color: dst === x.id ? t.accent : x.online ? t.ink : t.sub }}>{x.id}{x.rssi !== null ? ` ${x.rssi}` : ''}</Text>
                  </Pressable>
                ))}
              </View>
            </View>
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 10, alignItems: 'flex-end' }}>
              <View><Text style={{ color: t.sub, fontSize: 11 }}>횟수</Text><TextInput value={n} onChangeText={setN} keyboardType="number-pad" style={[st.input, { width: 70, color: t.ink, backgroundColor: t.bg, borderColor: t.line, textAlign: 'center' }]} /></View>
              <View><Text style={{ color: t.sub, fontSize: 11 }}>간격 s</Text><TextInput value={cad} onChangeText={setCad} keyboardType="number-pad" style={[st.input, { width: 70, color: t.ink, backgroundColor: t.bg, borderColor: t.line, textAlign: 'center' }]} /></View>
              <View style={{ flex: 1 }} />
              {rng?.running ? <Btn label="중지" danger onPress={() => void stop()} /> : <Btn label="시작" onPress={() => void start()} disabled={!target} />}
            </View>
            {!rng?.running ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 10 }}>
                <Text style={{ color: t.sub, fontSize: 12, flex: 1 }}>감시: 끌 때까지 {Math.max(5, Number(cad) || 10)} s마다 PING·PONG을 계속합니다 (횟수 무시). 연속 3회 무응답이면 알림, 다시 응답해도 알림. BLE가 끊겼다 붙으면 이어서 합니다.</Text>
                <Btn label="감시 시작" ghost onPress={() => void startMon()} disabled={!target} />
              </View>
            ) : null}
            <View>
              {stalled ? <Banner kind="alert" text={`노드에서 행(t:"rng")이 ${Math.round((now - lastRowAt) / 1000)} s째 오지 않습니다. PING 쓰기는 콘솔에 'PING ${rng?.dst} …'로 남아 있어야 하고, 실패했으면 '쓰기 실패'가 보입니다. 둘 다 있는데 행이 없으면 펌웨어가 BLE로 rng를 내보내지 않는 것입니다 — 콘솔 탭(원문 보기)으로 확인하세요.`} /> : null}
            </View>
            {!target?.vehicle?.hello ? <Text style={{ color: t.bad, fontSize: 12, marginTop: 8 }}>이 링크는 아직 hello를 못 받았습니다 — 콘솔에 'JSON 파싱 실패'가 있으면 노드의 hello 줄이 잘린 것(펌웨어 줄 버퍼), 없으면 재연결하세요.</Text>
            : proto < 1.26 ? <Text style={{ color: t.warn, fontSize: 12, marginTop: 8 }}>이 노드 펌웨어는 PROTOCOL {target?.vehicle?.hello?.proto ?? '?'} — PING verb(BLE v1.5)가 없어 err로 답할 수 있습니다.</Text> : null}
            {err ? <Text style={{ color: t.bad, fontSize: 12, marginTop: 8 }}>{err}</Text> : null}
            {rng?.refused ? <Banner kind="alert" text={/unknown command/i.test(rng.refused)
              ? `${self ?? '이 노드'} 펌웨어에 PING 명령이 없습니다 (BLE v1.5 미구현${target?.vehicle?.hello?.kind === 'fan' ? ' — 팬 컨트롤러는 PING을 모릅니다' : ''}). 링크 점검·감시는 PING을 아는 노드(마스크 노드 P5x/E01, BLE_6_lora_combo-seeeed)에 연결해서 하세요. 이 노드를 상대(응답자)로 고르는 건 됩니다.`
              : `노드가 PING을 거부했습니다: ${rng.refused}`} />
            : cmdErr && rng && cmdErr.at > rng.startedAt ? <Banner kind="alert" text={`노드 응답: ${cmdErr.s}`} /> : null}
          </>
        )}
      </Card>
      {unslotted.length ? <Banner kind="alert" text={`릴레이 켜짐 + 그리드 슬롯 없음: ${unslotted.join(', ')} — 이런 노드는 들은 프레임을 즉시 전부 재전송해 서로 충돌합니다. 상태 탭 → 포워드 그리드에서 슬롯을 주거나(예: GRID 0 2 / GRID 1 2) 릴레이를 하나만 남기세요. 연결되지 않은 릴레이는 여기서 안 보입니다.`} /> : null}
      {rng ? (
        <Card title={`${self ?? '?'} ↔ ${rng.dst} · ${rng.refused ? '시작 안 됨 (노드가 거부)' : monitoring ? `감시 중 ${mmss(elapsedS)}` : running ? '진행 중' : stalled ? '응답 없음 (노드에서 행이 오지 않음)' : mon ? `감시 종료 (${mmss(elapsedS)})` : '완료'} · ${hhmm(rng.startedAt)}`}>
          {mon?.lostAt !== null && mon?.lostAt !== undefined ? <Banner kind="alert" text={`${rng.dst} 응답 없음 ${mmss(Math.max(0, Math.round((now - mon.lostAt) / 1000)))} · 연속 ${mon.miss}회${mon.lastOkAt ? ` · 마지막 응답 ${hhmm(mon.lastOkAt)}` : ''}`} /> : null}
          <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10 }}>
            <Text style={{ fontSize: 34, fontWeight: '700', color: rows.length === 0 ? t.sub : okAll.length === rows.length ? t.good : okAll.length >= rows.length * 0.8 ? t.warn : t.bad, fontVariant: ['tabular-nums'] }}>
              {okAll.length} / {rows.length}
            </Text>
            <Text style={{ color: t.sub, fontSize: 13 }}>응답 · {mon ? `${mon.cadenceS} s마다 · 최근 20회 ${ok.length}/${vrows.length}${mon.miss ? ` · 연속 미스 ${mon.miss}` : ''}` : `계획 ${rng.total}`}{direct !== ok.length ? ` · 직접 ${direct}` : ''}{running && (mon || rows.length < rng.total) ? ` · 다음 행까지 ≤ ${Math.max(0, Math.round((lastRowAt + cadMs + 12_000 - now) / 1000))} s` : ''}</Text>
          </View>
          <KV rows={[
            ['여기서 들은 PONG', here.rssi !== null ? `${here.rssi} dBm · ${here.snr ?? '—'} dB` : '—', vHere === null ? undefined : vHere ? t.good : t.bad],
            ['저쪽이 들은 PING', there.rssi !== null ? `${there.rssi} dBm · ${there.snr ?? '—'} dB` : rows.length ? '— (상대 펌웨어가 PONG에 RSSI를 안 실음)' : '—', vThere === null ? undefined : vThere ? t.good : t.bad],
            ['판정', vHere === null ? '—' : saturated ? '근접 포화 (−30 dBm 이상) — 벤치 값, 판정 무의미. 설치 위치에서 다시' : vHere && vThere !== false ? '홉으로 인정 (양방향 마진 있음)' : '마진 부족 — 릴레이 자리를 옮기세요', vHere === null ? undefined : saturated ? t.warn : vHere && vThere !== false ? t.good : t.bad],
          ]} />
          <View style={{ marginTop: 8 }}>
            {(mon ? rows.slice(-40) : rows).slice().reverse().map((r) => (
              <Text key={`${r.batch ?? 0}:${r.seq}`} style={{ color: r.ok ? t.ink : t.bad, fontSize: 12, fontFamily: t.mono, paddingVertical: 1 }}>
                {mon ? `${hhmm(r.at)} ` : `#${String(r.seq).padStart(2, ' ')} `}{r.ok ? `${r.rssi ?? '—'}/${r.snr ?? '—'} ← ${r.prssi ?? '—'}/${r.psnr ?? '—'} ${r.hops < 0 ? '?' : r.hops}h ${r.rttMs ?? '—'}ms${r.late ? ' late' : ''}` : '응답 없음'}
              </Text>
            ))}
            {mon && rows.length > 40 ? <Text style={{ color: t.sub, fontSize: 11, marginTop: 4 }}>최근 40회만 표시 · 전체 {rows.length}회 (최대 360회 보관)</Text> : null}
          </View>
        </Card>
      ) : null}
    </ScrollView>
  );
}

const st = StyleSheet.create({
  sub: { fontSize: 12, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.8, marginTop: 12, marginBottom: 8 },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9, fontSize: 15 },
  chip: { borderWidth: 1, borderRadius: 99, paddingHorizontal: 10, paddingVertical: 5 },
});
