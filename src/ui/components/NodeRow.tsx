import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { MeshNode } from '../../store/types';
import { ROLE, ago, fmt, useTheme } from '../theme';
import { Tag } from './Base';
import { battPct, parseAir, parseCar, parseFS, parsePos, parseRB, parseRS, parseTm, splitTabs } from '../../protocol/l1';

export function describeNode(n: MeshNode): { tags: Array<{ text: string; hot?: boolean; accent?: boolean }>; text: string } {
  const tags: Array<{ text: string; hot?: boolean; accent?: boolean }> = [];
  let text = '';
  if (n.infoType === 'CAR') {
    const c = parseCar(n.info);
    if (c) {
      tags.push({ text: c.parked ? '차량 주차' : '차량 주행', accent: true });
      if (c.hot) tags.push({ text: '과열', hot: true });
      if (c.low) tags.push({ text: '배터리 부족', hot: true });
      const bits: string[] = [];
      if (c.tempC !== null) bits.push(`${c.tempC}°C`);
      if (c.rh !== null) bits.push(`${c.rh}%`);
      if (c.vbatMv !== null) bits.push(`${battPct(c.vbatMv)}% (${(c.vbatMv / 1000).toFixed(2)}V)`);
      if (c.nbr !== null) bits.push(`이웃 ${c.nbr}`);
      text = bits.join(' · ');
    }
  } else if (n.infoType === 'AIR') {
    const a = parseAir(n.info);
    if (a) {
      tags.push({ text: a.state === 'R' ? '공기질' : a.state === 'W' ? '공기질 예열' : '센서 없음', accent: a.state === 'R' });
      if (a.alarm) tags.push({ text: 'CO 경보', hot: true });
      const bits: string[] = [];
      if (a.coPpm !== null) bits.push(`CO ${a.coPpm} ppm`);
      if (a.ratio !== null) bits.push(`ratio ${a.ratio}`);
      if (a.mv !== null) bits.push(`${a.mv} mV`);
      if (a.nbr !== null) bits.push(`이웃 ${a.nbr}`);
      text = bits.join(' · ');
    }
  } else if (n.infoType === 'POS') {
    const ps = parsePos(n.info);
    if (ps) {
      tags.push({ text: '위치 보고', accent: true });
      const bits: string[] = [];
      if (ps.accM !== null) bits.push(`±${ps.accM} m`);
      bits.push(ps.src === 'P' ? '폰' : ps.src === 'G' ? 'GNSS' : ps.src === 'M' ? '수동' : '출처 미상');
      if (ps.ageS !== null) bits.push(`fix ${ps.ageS}s 전`);
      if (ps.floor && ps.floor !== '-') bits.push(`${ps.floor}층`);
      text = bits.join(' · ');
    }
  } else if (n.infoType === 'TM') {
    const tm = parseTm(n.info);
    if (tm) {
      tags.push({ text: '시각 보고' });
      const srcName = tm.src === 'G' ? 'GNSS' : tm.src === 'N' ? 'NTP' : tm.src === 'P' ? '폰' : tm.src === 'R' ? '중계' : '미상';
      const clock = tm.epochS !== null ? new Date(tm.epochS * 1000).toLocaleString('ko-KR') : '—';
      text = `${clock} · ${srcName}${tm.ageS !== null ? ` · 동기 ${Math.round(tm.ageS / 60)}분 전` : ''}`;
    }
  } else if (n.infoType === 'RB') {
    const rb = parseRB(n.info);
    tags.push({ text: `라우터 ${rb.caps}` });
    text = [rb.floor, rb.room].filter((x) => x && x !== '-').join(' ');
  } else if (n.infoType === 'RS') {
    const rs = parseRS(n.info);
    tags.push({ text: 'relay 상태' });
    text = `heard ${rs.heard ?? '—'} · fwd ${rs.fwd ?? '—'} · drop ${rs.drop ?? '—'}`;
  } else if (n.infoType === 'FS') {
    const fs = parseFS(n.info);
    tags.push({ text: '팬' });
    text = `duty ${fs.duty ?? '—'} · ${fs.rpm ?? '—'} rpm`;
  } else if (n.infoType === 'CS') {
    tags.push({ text: '마스크 노드 · CS' });
    const rest = splitTabs(n.info, 1)[1] ?? '';
    // "ifft=1.17m ps=1.7m rtt=12m peer=P12" (bare or tab-separated) → "P12까지 1.17 m"
    const ifft = /ifft=([-\d.]+)/.exec(rest)?.[1];
    const peer = /peer=([A-Z][0-9A-F]{2})/.exec(rest)?.[1];
    text = ifft ? `${peer ? `${peer}까지 ` : ''}${ifft} m (ifft)` : rest.replace(/\t/g, ' ');
  }
  return { tags, text };
}

export function nodeTitle(n: MeshNode): string {
  return n.name || (n.infoType === 'RB' ? '엣지 라우터' : n.infoType === 'AIR' || n.infoType === 'CS' ? '마스크 노드' : ROLE[n.id[0]]) || n.id;
}

export function NodeRow({ n, now }: { n: MeshNode; now: number }) {
  const t = useTheme();
  const d = describeNode(n);
  const hops = n.hops === 0 ? '직접' : n.hops > 0 ? `${n.hops}홉 경유` : '홉 미상';
  const pct = n.rssi === null ? 0 : Math.max(4, Math.min(100, ((n.rssi + 125) / 85) * 100));
  return (
    <View style={[s.row, { borderTopColor: t.line, opacity: n.online ? 1 : 0.5 }]}>
      <View style={[s.id, { backgroundColor: t.bg }]}>
        <Text style={{ fontWeight: '700', fontSize: 13, color: t.ink }}>{n.id}</Text>
      </View>
      <View style={{ flex: 1 }}>
        <Text style={{ fontWeight: '600', color: t.ink }}>
          {nodeTitle(n)}
          {!n.online ? <Text style={{ color: t.bad, fontSize: 12 }}>  · 끊김</Text> : null}
        </Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' }}>
          {d.tags.map((tg, i) => <Tag key={i} text={tg.text} color={tg.hot ? t.bad : tg.accent ? t.accent : undefined} />)}
          {d.text ? <Text style={{ fontSize: 12, color: t.sub }}>{d.text}</Text> : null}
        </View>
        <Text style={{ fontSize: 12, color: t.sub }}>
          {ago(n.lastSeen, now)} · {n.lastType || '—'} · {hops} · {n.frames}프레임
          {n.peerRssi !== null ? ` · 상대측 ${n.peerRssi} dBm` : ''}
          {n.lat !== null ? ' · 📍' : ''}
        </Text>
      </View>
      <View style={{ alignItems: 'flex-end', minWidth: 74 }}>
        {n.rssi === null ? (
          <Text style={{ fontSize: 12, color: t.sub }}>RSSI —</Text>
        ) : (
          <>
            <Text style={{ fontSize: 12, color: t.sub, fontVariant: ['tabular-nums'] }}>{n.rssi} dBm · {fmt(n.snr)} dB</Text>
            <View style={[s.bar, { backgroundColor: t.line }]}><View style={{ width: `${pct}%`, height: '100%', backgroundColor: t.accent }} /></View>
          </>
        )}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', gap: 10, alignItems: 'center', paddingVertical: 10, borderTopWidth: StyleSheet.hairlineWidth },
  id: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  bar: { height: 5, borderRadius: 3, marginTop: 4, overflow: 'hidden', width: 74 },
});
