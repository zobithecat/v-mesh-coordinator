import React from 'react';
import { LayoutAnimation, Platform, Pressable, StyleSheet, Text, UIManager, View, ViewStyle, TextStyle, StyleProp } from 'react-native';

if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) UIManager.setLayoutAnimationEnabledExperimental(true);
import { useTheme } from '../theme';

export function Card({ title, children, style }: { title?: string; children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  const t = useTheme();
  return (
    <View style={[{ backgroundColor: t.card, borderColor: t.line }, s.card, style]}>
      {title ? <Text style={[s.cardTitle, { color: t.sub }]}>{title}</Text> : null}
      {children}
    </View>
  );
}

export function KV({ rows }: { rows: Array<[string, string | number | null | undefined, string?]> }) {
  const t = useTheme();
  return (
    <View>
      {rows.map(([k, v, color], i) => (
        <View key={i} style={s.kvRow}>
          <Text style={{ color: t.sub, fontSize: 13 }}>{k}</Text>
          <Text style={{ color: color ?? t.ink, fontSize: 13, fontVariant: ['tabular-nums'], flexShrink: 1, textAlign: 'right' }}>
            {v === null || v === undefined || v === '' ? '—' : String(v)}
          </Text>
        </View>
      ))}
    </View>
  );
}

export function Btn({ label, onPress, ghost, disabled, danger, small, style }: {
  label: string; onPress: () => void; ghost?: boolean; disabled?: boolean; danger?: boolean; small?: boolean; style?: StyleProp<ViewStyle>;
}) {
  const t = useTheme();
  const bg = ghost ? 'transparent' : danger ? t.bad : t.accent;
  const fg = ghost ? (danger ? t.bad : t.accent) : t.accentInk;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        s.btn, small && s.btnSmall,
        { backgroundColor: bg, borderColor: ghost ? t.line : bg, opacity: disabled ? 0.45 : pressed ? 0.75 : 1 },
        style,
      ]}
    >
      <Text style={{ color: fg, fontWeight: '600', fontSize: small ? 13 : 15 }}>{label}</Text>
    </Pressable>
  );
}

export function Pill({ text, color, style }: { text: string; color?: string; style?: StyleProp<TextStyle> }) {
  const t = useTheme();
  const c = color ?? t.sub;
  return (
    <Text style={[s.pill, { color: c, borderColor: c }, style]}>{text}</Text>
  );
}

export function Tag({ text, color }: { text: string; color?: string }) {
  const t = useTheme();
  return <Text style={[s.tag, { backgroundColor: t.bg, color: color ?? t.sub }]}>{text}</Text>;
}

export function Empty({ text }: { text: string }) {
  const t = useTheme();
  return <Text style={{ color: t.sub, textAlign: 'center', paddingVertical: 26, fontSize: 13, lineHeight: 20 }}>{text}</Text>;
}

export function Banner({ text, kind, onPress }: { text: string; kind: 'hot' | 'alert' | 'info'; onPress?: () => void }) {
  const t = useTheme();
  const c = kind === 'hot' ? t.bad : kind === 'alert' ? t.warn : t.sub;
  return (
    <Pressable onPress={onPress} style={[s.banner, { borderColor: c, backgroundColor: t.card }]}>
      <Text style={{ color: c, fontWeight: kind === 'info' ? '400' : '600' }}>{text}</Text>
    </Pressable>
  );
}

/** Collapsible section. Controlled (open/onToggle) or self-managed (defaultOpen). */
export function Accordion({ title, subtitle, open, defaultOpen = false, onToggle, right, children, style }: {
  title: string; subtitle?: string; open?: boolean; defaultOpen?: boolean; onToggle?: (open: boolean) => void;
  right?: React.ReactNode; children: React.ReactNode; style?: StyleProp<ViewStyle>;
}) {
  const t = useTheme();
  const [selfOpen, setSelfOpen] = React.useState(defaultOpen);
  const isOpen = open ?? selfOpen;
  const toggle = () => {
    LayoutAnimation.configureNext(LayoutAnimation.create(180, 'easeInEaseOut', 'opacity'));
    if (onToggle) onToggle(!isOpen); else setSelfOpen(!isOpen);
  };
  return (
    <View style={[{ backgroundColor: t.card, borderColor: t.line }, s.card, { padding: 0, overflow: 'hidden' }, style]}>
      <Pressable onPress={toggle} style={({ pressed }) => [s.accHead, { opacity: pressed ? 0.7 : 1 }]}>
        <Text style={{ color: t.sub, fontSize: 13, width: 16 }}>{isOpen ? '▾' : '▸'}</Text>
        <View style={{ flex: 1 }}>
          <Text style={{ color: t.ink, fontWeight: '600', fontSize: 14 }}>{title}</Text>
          {subtitle ? <Text style={{ color: t.sub, fontSize: 12 }} numberOfLines={1}>{subtitle}</Text> : null}
        </View>
        {right}
      </Pressable>
      {isOpen ? <View style={{ paddingHorizontal: 14, paddingBottom: 14 }}>{children}</View> : null}
    </View>
  );
}

export function Dot({ on, color }: { on: boolean; color?: string }) {
  const t = useTheme();
  return <View style={[s.dot, { backgroundColor: on ? (color ?? t.good) : t.sub }]} />;
}

const s = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 14, padding: 14, marginBottom: 12 },
  cardTitle: { fontSize: 12, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.8, marginBottom: 10 },
  kvRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 14, paddingVertical: 2 },
  btn: { borderRadius: 10, paddingVertical: 9, paddingHorizontal: 14, alignItems: 'center', borderWidth: 1 },
  btnSmall: { paddingVertical: 6, paddingHorizontal: 10 },
  pill: { fontSize: 12, fontWeight: '600', paddingVertical: 3, paddingHorizontal: 9, borderRadius: 99, borderWidth: 1, overflow: 'hidden' },
  tag: { fontSize: 10.5, fontWeight: '600', paddingVertical: 1, paddingHorizontal: 6, borderRadius: 5, marginRight: 4, overflow: 'hidden' },
  banner: { borderRadius: 12, padding: 11, marginBottom: 12, borderWidth: 1 },
  accHead: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, paddingVertical: 12 },
  dot: { width: 9, height: 9, borderRadius: 5 },
});
