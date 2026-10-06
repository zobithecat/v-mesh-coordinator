import { useColorScheme } from 'react-native';

export interface Theme {
  dark: boolean;
  bg: string; card: string; ink: string; sub: string; line: string;
  accent: string; accentInk: string; warn: string; bad: string; good: string;
  bubbleRx: string; bubbleTx: string; bubbleTxInk: string; mono: string;
}

const light: Theme = {
  dark: false, bg: '#f3f1ec', card: '#ffffff', ink: '#1d1c1a', sub: '#6e6a62', line: '#e2ded5',
  accent: '#0f6e5c', accentInk: '#ffffff', warn: '#b4540a', bad: '#b3261e', good: '#1d7a3e',
  bubbleRx: '#ebe8e0', bubbleTx: '#0f6e5c', bubbleTxInk: '#ffffff', mono: 'Menlo',
};
const dark: Theme = {
  dark: true, bg: '#141513', card: '#1e201d', ink: '#ecebe6', sub: '#9a978e', line: '#30332e',
  accent: '#4fc3a8', accentInk: '#0c1f1a', warn: '#f0a04b', bad: '#ff8a80', good: '#6fd08c',
  bubbleRx: '#2a2d29', bubbleTx: '#2f8f7a', bubbleTxInk: '#ffffff', mono: 'Menlo',
};

export function useTheme(): Theme {
  return useColorScheme() === 'dark' ? dark : light;
}

export function dur(s: number): string {
  s = Math.max(0, Math.round(s));
  if (s < 60) return `${s}초`;
  if (s < 3600) return `${Math.floor(s / 60)}분 ${s % 60}초`;
  if (s < 86400) return `${Math.floor(s / 3600)}시간 ${Math.floor((s % 3600) / 60)}분`;
  return `${Math.floor(s / 86400)}일 ${Math.floor((s % 86400) / 3600)}시간`;
}
export const ago = (t: number, now = Date.now()) => dur((now - t) / 1000) + ' 전';
export const hhmm = (t: number) => new Date(t).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
export const fmt = (v: number | null | undefined, d = 1) => (v === null || v === undefined ? '—' : Number(v).toFixed(d));
export const ROLE: Record<string, string> = { T: 'T-Deck', P: '페이저', R: 'relay', F: '팬', E: '엣지' };
