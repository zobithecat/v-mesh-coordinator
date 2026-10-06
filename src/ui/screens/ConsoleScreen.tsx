import React, { useEffect, useMemo, useRef } from 'react';
import { FlatList, Switch, Text, View } from 'react-native';
import { useStore } from '../../store/useStore';
import { Btn } from '../components/Base';
import { useTheme } from '../theme';
import { ConsoleLine } from '../../store/types';

export default function ConsoleScreen() {
  const t = useTheme();
  const lines = useStore((s) => s.console);
  const settings = useStore((s) => s.settings);
  const setSettings = useStore((s) => s.setSettings);
  const clear = useStore((s) => s.clearConsole);
  const ref = useRef<FlatList>(null);
  const shown = useMemo(() => lines.filter((l) => settings.showBeacons || !l.hidden), [lines, settings.showBeacons]);
  useEffect(() => { setTimeout(() => ref.current?.scrollToEnd({ animated: false }), 30); }, [shown.length]);

  const color = (c: ConsoleLine['cls']) =>
    c === 'err' ? t.warn : c === 'me' ? '#a78bfa' : c === 'sys' ? t.sub : c === 'L1' ? t.accent : c === 'corrupt' || c === 'dup' ? t.bad : c === 'json' ? t.sub : t.ink;

  const render = (l: ConsoleLine) => {
    let body = l.text;
    if (!settings.rawConsole) {
      const m = l.text.match(/^R\|([^|]*)\|([^|]*)\|([^|]*)\|([\s\S]*)$/);
      if (m) body = `${m[1]} ttl${m[3]}  ${m[4]}`;
    }
    return (
      <Text style={{ fontFamily: t.mono, fontSize: 12, color: color(l.cls), paddingVertical: 3, borderBottomWidth: 1, borderBottomColor: t.line }}>
        <Text style={{ color: t.sub, fontSize: 11 }}>{new Date(l.at).toTimeString().slice(0, 8)} </Text>
        {body.replace(/\t/g, ' ⇥ ')}
      </Text>
    );
  };

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <FlatList ref={ref} data={shown} keyExtractor={(l) => String(l.id)} renderItem={({ item }) => render(item)}
        contentContainerStyle={{ padding: 12 }}
        ListEmptyComponent={<Text style={{ color: t.sub, textAlign: 'center', padding: 26 }}>장치를 연결하면 메시 라인이 여기 그대로 뜹니다.</Text>} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, padding: 10, borderTopWidth: 1, borderTopColor: t.line, backgroundColor: t.card }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <Switch value={settings.showBeacons} onValueChange={(v) => setSettings({ showBeacons: v })} />
          <Text style={{ color: t.sub, fontSize: 12 }}>비콘(HB/!RS/!RB/중복)</Text>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <Switch value={settings.rawConsole} onValueChange={(v) => setSettings({ rawConsole: v })} />
          <Text style={{ color: t.sub, fontSize: 12 }}>원문</Text>
        </View>
        <View style={{ flex: 1 }} />
        <Btn label="지우기" ghost small onPress={clear} />
      </View>
    </View>
  );
}
