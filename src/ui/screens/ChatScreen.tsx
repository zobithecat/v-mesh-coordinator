import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useStore } from '../../store/useStore';
import { ChatMessage } from '../../store/types';
import { Btn } from '../components/Base';
import { hhmm, useTheme } from '../theme';
import { connections } from '../../ble/connection';
import { utf8Len } from '../../protocol/mesh';

function Bubble({ m, t }: { m: ChatMessage; t: ReturnType<typeof useTheme> }) {
  const tx = m.dir === 'tx';
  const hop = m.hops === 0 ? '직접' : m.hops > 0 ? `${m.hops}홉` : '';
  return (
    <View style={[s.msg, tx ? { alignSelf: 'flex-end', backgroundColor: t.bubbleTx, borderBottomRightRadius: 5 } : { alignSelf: 'flex-start', backgroundColor: t.bubbleRx, borderBottomLeftRadius: 5 }]}>
      {!tx ? (
        <Text style={{ fontSize: 11, opacity: 0.7, color: t.ink, marginBottom: 2 }}>
          {m.fromName ? `${m.fromName} · ${m.from}` : m.from}{m.rssi !== null ? ` · ${m.rssi} dBm` : ''}{hop ? ` · ${hop}` : ''}
        </Text>
      ) : null}
      <Text style={{ color: tx ? t.bubbleTxInk : t.ink, fontSize: 15 }}>{m.text}</Text>
      <Text style={{ fontSize: 10.5, opacity: 0.65, marginTop: 3, color: tx ? t.bubbleTxInk : t.ink }}>
        {hhmm(m.at)}{m.partial ? ' · 일부만 수신됨(잘림)' : ''}{tx ? (m.pending ? ' · 전송 중…' : ' · 전송됨') : ''}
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
  const listRef = useRef<FlatList>(null);

  const connected = useMemo(() => Object.values(links).filter((l) => l.state === 'connected'), [links]);
  const target = connected.find((l) => l.deviceId === via) ?? connected[0] ?? null;
  const link = target ? connections.link(target.deviceId) : null;
  const max = link?.chatMaxBytes ?? 60;
  const bytes = utf8Len(text);

  useEffect(() => { setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 50); }, [messages.length]);

  const send = async () => {
    const tt = text.trim();
    if (!tt || !target) return;
    setErr('');
    try {
      await connections.sendChat(target.deviceId, tt);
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
        {err || (bytes ? `${bytes} / ${max} B${max > 60 ? ` · LoRa 패킷 ${Math.ceil(bytes / 60) + 2}개` : ' · 공중 ~0.3 s'}` : target ? `${target.kind === 'tdeck' ? 'T-Deck' : '차량 페이저'} 이름으로 메시에 송신됩니다` : '')}
      </Text>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  msg: { maxWidth: '84%', paddingVertical: 8, paddingHorizontal: 12, borderRadius: 16 },
  input: { flex: 1, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9, fontSize: 15 },
  chip: { borderWidth: 1, borderRadius: 99, paddingHorizontal: 10, paddingVertical: 4 },
});
