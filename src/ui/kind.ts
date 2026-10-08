import { VehicleHello } from '../store/types';

/** Every nRF54L15 board (P10/P11 ME25LS02 anchors, P50 XIAO combo) is a mask node; the car pager is the only vehicle. */
export const isMaskNode = (h?: VehicleHello | null) => !!h && (h.kind === 'air' || h.kind === 'anchor' || h.kind === 'mask');
export function nodeKindLabel(h?: VehicleHello | null, fallback = '차량 페이저'): string {
  if (!h) return fallback;
  if (isMaskNode(h)) return `마스크 노드${h.board ? ` · ${h.board}` : ''}`;
  return fallback;
}
