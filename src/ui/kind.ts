import { VehicleHello } from '../store/types';

/**
 * Every nRF54L15 board (P10/P11 ME25LS02, P50 XIAO) is a mask node; the car pagers are P01–P09.
 * hello.kind decides when present; a node without it is a vehicle only if its id is P01–P09
 * (older firmware on a mask node must not get the 주행/주차 card).
 */
export const isVehicleId = (id?: string | null) => !!id && /^P0[1-9]$/.test(id);
export const isMaskNode = (h?: VehicleHello | null) =>
  !!h && (h.kind === 'air' || h.kind === 'anchor' || h.kind === 'mask' || (h.kind === undefined && !isVehicleId(h.id)));
export function nodeKindLabel(h?: VehicleHello | null, fallback = '차량 페이저'): string {
  if (!h) return fallback;
  if (isMaskNode(h)) return `마스크 노드${h.board ? ` · ${h.board}` : ''}`;
  return fallback;
}
