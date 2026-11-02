import { KnownDevice, LinkInfo, VehicleHello, VehicleStatus } from '../store/types';

/**
 * Every nRF54L15 board (P10/P11 ME25LS02, P50 XIAO) is a mask node; the car pagers are P01–P09.
 * hello.kind decides when present; a node without it is a vehicle only if its id is P01–P09
 * (older firmware on a mask node must not get the 주행/주차 card).
 */
export const isVehicleId = (id?: string | null) => !!id && /^P0[1-9]$/.test(id);
export const isMaskNode = (h?: VehicleHello | null) =>
  !!h && (h.kind === 'air' || h.kind === 'anchor' || h.kind === 'mask' || h.kind === 'fan' || (h.kind === undefined && !isVehicleId(h.id)));
/** lora-fan-control: same card as a mask node, with a fan card in place of Channel Sounding. */
export const isFanNode = (h?: VehicleHello | null) => h?.kind === 'fan';

/**
 * Same question for a whole link, with fallbacks for when hello has not arrived (or did not
 * parse): the status keys only a mask node sends, then the id the device name carries.
 */
export function isMaskLink(l: LinkInfo | undefined, d?: KnownDevice): boolean {
  const h = l?.vehicle?.hello;
  if (h) return isMaskNode(h);
  const s: VehicleStatus | null | undefined = l?.vehicle?.status;
  if (s && (s.cs !== undefined || s.gst !== undefined || s.cslink !== undefined || s.phone_mtu !== undefined)) return true;
  const id = d?.selfNodeId ?? /^PAGER-([A-Z][0-9A-F]{2})$/.exec(d?.name ?? '')?.[1] ?? null;
  if (id) return !isVehicleId(id);
  return false;
}
export function nodeKindLabel(h?: VehicleHello | null, fallback = '차량 페이저'): string {
  if (!h) return fallback;
  if (isFanNode(h)) return `팬 노드${h.board ? ` · ${h.board}` : ''}`;
  if (isMaskNode(h)) return `마스크 노드${h.board ? ` · ${h.board}` : ''}`;
  return fallback;
}
