import { DeviceKind } from '../store/types';
import { RxInfo } from '../protocol/mesh';

/** Events a link raises toward the coordinator. Both device kinds map onto this. */
export interface LinkEvents {
  log: (cls: 'sys' | 'err' | 'L0' | 'L1' | 'L2' | 'bare' | 'json' | 'corrupt' | 'dup' | 'me', text: string, hidden?: boolean) => void;
  nodeTouch: (id: string, patch: {
    name?: string; lastType?: string; infoType?: string; info?: string; rssi?: number | null; snr?: number | null;
    peerRssi?: number | null; hops?: number; framesAbs?: number; framesDelta?: number; ageS?: number;
  }) => void;
  message: (text: string, info: RxInfo & { partial: boolean; ageS?: number; mid?: string; dst?: string }) => void;
  l1: (type: string, args: string, info: RxInfo & { ageS?: number }) => void;
  txDone: () => void;
  statusChanged: () => void;
}

export interface MeshLink {
  readonly kind: DeviceKind;
  readonly deviceId: string;
  open(): Promise<void>;
  close(): void;
  sendChat(text: string): Promise<void>;
  /** Device-specific command (vehicle: GET/ID/BCN). No-op where unsupported. */
  command(cmd: string): Promise<void>;
  /** Max bytes one chat message may carry on this link. */
  readonly chatMaxBytes: number;
  /** Periodic housekeeping (frame idle expiry etc.). */
  tick(): void;
  /** The node's own routing id if the link reveals it (pager `hello.id`); null when unknown (T-Deck). */
  readonly selfNodeId: string | null;
}
