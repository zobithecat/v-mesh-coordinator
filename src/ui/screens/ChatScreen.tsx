import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useStore } from '../../store/useStore';
import { ChatMessage } from '../../store/types';
import { Btn } from '../components/Base';
import { hhmm, useTheme } from '../theme';
import { connections } from '../../ble/connection';
import { utf8Len } from '../../protocol/mesh';
import { positionForPin } from '../../services/location';
import { sharePositionNow } from '../../services/coordinator';

function Bubble({ m, t }: { m: ChatMessage; t: ReturnType<typeof useTheme> }) {
  const tx = m.dir === 'tx';
  const hop = m.hops === 0 ? '직접' : m.hops > 0 ? `${m.hops}홉` : '';
  return (
    <View style={[s.msg, tx ? { alignSelf: 'flex-end', backgroundColor: t.bubbleTx, borderBottomRightRadius: 5 } : { alignSelf: 'flex-start', backgroundColor: t.bubbleRx, borderBottomLeftRadius: 5 }]}>
      {!tx ? (
        <Text style={{ fontSize: 11, opacity: 0.7, color: t.ink, marginBottom: 2 }}>
          {m.fromName ? (m.from && m.from !== '?' ? `${m.fromName} · ${m.from}` : m.fromName) : m.from === '?' ? '발신자 미상' : m.from}{m.rssi !== null ? ` · ${m.rssi} dBm` : ''}{hop ? ` · ${hop}` : ''}
        </Text>
      ) : null}
      <Text style={{ color: tx ? t.bubbleTxInk : t.ink, fontSize: 15 }}>{m.text}</Text>
      <Text style={{ fontSize: 10.5, opacity: 0.65, marginTop: 3, color: tx ? t.bubbleTxInk : t.ink }}>
        {hhmm(m.at)}{m.partial ? ' · 일부만 수신됨(잘림)' : ''}
        {tx ? (m.kind === 'mesh'
          ? (m.pending ? ' · 영수증 대기…' : m.failed ? ' · 도달 안 됨 (1분 내 영수증 없음)' : ' · 도달 확인')
          : (m.pending ? ' · 전송 중…' : ' · 전송됨')) : ''}
      </Text>
    </View>
  );
}

export default function ChatScreen() {
  const t = useTheme();
  const messages = useStore((s) => s.messages);
  const links = useStore((s) => s.links);
  const devices = useStore((s) => s.devices);
  const [text, setText] = useState('');
  const [err, setErr] = useState('');
  const [via, setVia] = useState<string | null>(null);
  const [bleMesh, setBleMesh] = useState(false);
  const [presetBusy, setPresetBusy] = useState(false);

  // Mask on, one hand, moving: nobody types 60 bytes. Three presets, position appended
  // ("@lat,lon", 5 decimals ≈ 1 m), sent as ordinary chat so every node renders them; the
  // distress one also makes the connected node beacon !POS right now.
  const PRESETS: Array<{ label: string; text: string; sos?: boolean }> = [
    { label: '🆘 구조 요청', text: '구조 요청', sos: true },
    { label: '✅ 안전함', text: '안전함' },
    { label: '🚶 이동 중', text: '이동 중' },
  ];
  const sendPreset = async (p: { text: string; sos?: boolean }) => {
    if (!target || presetBusy) return;
    setPresetBusy(true); setErr('');
    try {
      const fix = p.sos ? await sharePositionNow(target.deviceId) : await positionForPin();
      const body = fix ? `${p.text} @${fix.lat.toFixed(5)},${fix.lon.toFixed(5)}` : p.text;
      await connections.sendChat(target.deviceId, body);
    } catch (e: any) { setErr(e?.message ?? String(e)); }
    finally { setPresetBusy(false); }
  };
  const listRef = useRef<FlatList>(null);

  const connected = useMemo(() => Object.values(links).filter((l) => l.state === 'connected'), [links]);
  const target = connected.find((l) => l.deviceId === via) ?? connected[0] ?? null;
  const link = target ? connections.link(target.deviceId) : null;
  const meshCapable = !!(target?.vehicle?.hello?.kind === 'air' && target.vehicle?.status?.mesh); // anchors' mesh stub has no chat verb
  const useMesh = meshCapable && bleMesh;
  const max = useMesh ? 87 : link?.chatMaxBytes ?? 60;
  const bytes = utf8Len(text);

  useEffect(() => { setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 50); }, [messages.length]);

  const send = async () => {
    const tt = text.trim();
    if (!tt || !target) return;
    setErr('');
    // mesh rule (fw 2026-10-07): ≤ 87 B UTF-8, no emoji (LoRa / dashboard log convention)
    if (useMesh && /\p{Extended_Pictographic}/u.test(tt)) { setErr('BLE 메시 채팅엔 이모지를 넣지 않습니다'); return; }
    try {
      if (useMesh) await connections.sendMeshChat(target.deviceId, tt);
      else await connections.sendChat(target.deviceId, tt);
      setText('');
    } catch (e: any) { setErr(e?.message ?? String(e)); }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: t.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={90}>
      <FlatList
        ref={listRef}
        data={messages}
        keyExtractor={(m) => m.id}
        contentContainerStyle={{ padding: 16, gap: 6, flexGrow: 1, justifyContent: 'flex-end' }}
        renderItem={({ item }) => <Bubble m={item} t={t} />}
        ListEmptyComponent={<Text style={{ color: t.sub, textAlign: 'center', padding: 26 }}>메시지가 없습니다</Text>}
      />
      {target ? (
        <View style={{ flexDirection: 'row', gap: 6, paddingHorizontal: 16, paddingBottom: 6 }}>
          {PRESETS.map((p) => (
            <Pressable key={p.text} onPress={() => void sendPreset(p)} disabled={presetBusy}
              style={[s.chip, { flex: 1, alignItems: 'center', paddingVertical: 8, borderColor: p.sos ? t.bad : t.line, backgroundColor: t.card, opacity: presetBusy ? 0.5 : 1 }]}>
              <Text style={{ fontSize: 13, fontWeight: '600', color: p.sos ? t.bad : t.ink }}>{p.label}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {meshCapable ? (
        <View style={{ flexDirection: 'row', gap: 6, paddingHorizontal: 16, paddingBottom: 4 }}>
          {[['LoRa 메시', false], ['BLE 메시 (≤ 87 B)', true]].map(([label, m]) => (
            <Pressable key={String(m)} onPress={() => setBleMesh(m as boolean)}
              style={[s.chip, { borderColor: bleMesh === m ? t.accent : t.line, backgroundColor: t.card }]}>
              <Text style={{ fontSize: 12, color: bleMesh === m ? t.accent : t.sub }}>{label as string}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {connected.length > 1 ? (
        <View style={{ flexDirection: 'row', gap: 6, paddingHorizontal: 16, paddingBottom: 4 }}>
          {connected.map((l) => (
            <Pressable key={l.deviceId} onPress={() => setVia(l.deviceId)}
              style={[s.chip, { borderColor: target?.deviceId === l.deviceId ? t.accent : t.line, backgroundColor: t.card }]}>
              <Text style={{ fontSize: 12, color: target?.deviceId === l.deviceId ? t.accent : t.sub }}>{devices[l.deviceId]?.name ?? l.name}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      <View style={{ flexDirection: 'row', gap: 8, padding: 12, paddingTop: 4 }}>
        <TextInput
          value={text} onChangeText={setText} onSubmitEditing={send} editable={!!target} returnKeyType="send"
          placeholder={target ? `메시지 (${max} B)` : '연결된 장치가 없습니다'} placeholderTextColor={t.sub}
          style={[s.input, { color: t.ink, backgroundColor: t.card, borderColor: bytes > max ? t.bad : t.line }]}
        />
        <Btn label="전송" onPress={send} disabled={!target || !text.trim() || bytes > max} />
      </View>
      <Text style={{ color: err ? t.bad : t.sub, fontSize: 11, paddingHorizontal: 16, paddingBottom: 8 }}>
        {err || (bytes ? `${bytes} / ${max} B${useMesh ? ' · BLE 메시 단일 PDU' : max > 60 ? ` · LoRa 패킷 ${Math.ceil(bytes / 60) + 2}개` : ' · 공중 ~0.3 s'}` : target ? `${target.kind === 'tdeck' ? 'T-Deck' : target.vehicle?.hello?.kind === 'air' ? '공기질 노드' : target.vehicle?.hello?.kind === 'anchor' ? 'CS 앵커' : '차량 페이저'} 이름으로 ${useMesh ? 'BLE 메시' : 'LoRa 메시'}에 송신됩니다` : '')}
      </Text>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  msg: { maxWidth: '84%', paddingVertical: 8, paddingHorizontal: 12, borderRadius: 16 },
  input: { flex: 1, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9, fontSize: 15 },
  chip: { borderWidth: 1, borderRadius: 99, paddingHorizontal: 10, paddingVertical: 4 },
});
