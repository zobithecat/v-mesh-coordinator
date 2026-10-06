import { Subscription } from 'react-native-ble-plx';
import { bleManager } from './manager';
import { TDECK_CTL, TDECK_NOTE, TDECK_RX, TDECK_STATUS, TDECK_SVC, TDECK_TX } from './uuids';
import { b64ToBytes, b64ToUtf8, utf8Encode, utf8ToB64 } from './codec';
import { LinkEvents, MeshLink } from './link';
import { MeshEngine, LINE_MAX_BYTES, utf8Truncate } from '../protocol/mesh';
import { BEACON_TYPES } from '../protocol/l1';
import { useStore } from '../store/useStore';
import { parseTDeckStatus } from '../protocol/tdeckStatus';
export { parseTDeckStatus };

export class TDeckLink implements MeshLink {
  readonly kind = 'tdeck' as const;
  readonly chatMaxBytes = LINE_MAX_BYTES;
  readonly selfNodeId: string | null = null; // the gateway never pushes its own frames, so its id is not on this link
  private subs: Subscription[] = [];
  private closed = false;
  private engine: MeshEngine;
  private note: { meta: string; parts: Uint8Array[]; total: number } | null = null;
  private noteCount = 0;

  constructor(readonly deviceId: string, private ev: LinkEvents) {
    this.engine = new MeshEngine({
      onFrame: (env, cls, hidden) => {
        const raw = `R|${env.src}|${env.pktid}|${env.ttl}|${env.payload}`;
        this.ev.log(cls, raw, hidden || (cls === 'L1' && BEACON_TYPES.has(env.payload.slice(1).split('\t')[0])));
      },
      onNodeTouch: (id, p) => this.ev.nodeTouch(id, p),
      onMessage: (text, info, partial) => this.ev.message(text, { ...info, partial }),
      onL1: (type, args, info) => this.ev.l1(type, args, info),
      onCorrupt: (raw) => this.ev.log('corrupt', raw, true),
      onDuplicate: (env) => this.ev.log('dup', `R|${env.src}|${env.pktid}|${env.ttl}|${env.payload}`, true),
    });
  }

  async open(): Promise<void> {
    const id = this.deviceId;
    // RX lines — the mesh verbatim, one envelope per notification
    this.subs.push(
      bleManager.monitorCharacteristicForDevice(id, TDECK_SVC, TDECK_RX, (err, ch) => {
        if (err) { if (!this.closed) this.ev.log('err', `RX 구독 오류: ${err.message}`); return; }
        if (!ch?.value) return;
        const text = b64ToUtf8(ch.value);
        this.ev.statusChanged(); // any line = the link is alive (dead-man alarm pushed out)
        if (text.startsWith('N ')) { this.onNoteMeta(text); return; }
        this.engine.feed(text);
      }),
    );
    // Voice note blobs (kept, counted; in-app codec2 decode is a later stage)
    try {
      this.subs.push(
        bleManager.monitorCharacteristicForDevice(id, TDECK_SVC, TDECK_NOTE, (err, ch) => {
          if (err || !ch?.value) return;
          this.onNotePiece(b64ToBytes(ch.value));
        }),
      );
    } catch (e: any) { this.ev.log('err', `note 특성 없음: ${e?.message ?? e}`); }
    // Status is READ_AUTHEN: this read is what forces the bond (passkey on the T-Deck screen)
    try {
      const st = await bleManager.readCharacteristicForDevice(id, TDECK_SVC, TDECK_STATUS);
      if (st.value) this.onStatus(b64ToUtf8(st.value));
      this.subs.push(
        bleManager.monitorCharacteristicForDevice(id, TDECK_SVC, TDECK_STATUS, (err, ch) => {
          if (err || !ch?.value) return;
          this.onStatus(b64ToUtf8(ch.value));
        }),
      );
    } catch (e: any) { this.ev.log('err', `상태 읽기 실패(본딩 취소?): ${e?.message ?? e}`); }
    // The phone is the T-Deck's clock in gateway mode (Wi-Fi off, GPS maybe indoors)
    try {
      await bleManager.writeCharacteristicWithResponseForDevice(
        id, TDECK_SVC, TDECK_CTL, utf8ToB64('T' + Math.floor(Date.now() / 1000)),
      );
      this.ev.log('sys', `시계 전송: ${new Date().toLocaleTimeString()}`);
    } catch (e: any) { this.ev.log('err', `시계 전송 실패: ${e?.message ?? e}`); }
  }

  close(): void {
    this.closed = true;
    this.subs.forEach((s) => s.remove());
    this.subs = [];
  }

  tick(): void { this.engine.tick(); }

  async sendChat(text: string): Promise<void> {
    let t = text.trim();
    if (!t) return;
    if (t.startsWith('!') || t.startsWith('R|') || t.startsWith('[')) throw new Error("'!' / 'R|' / '[' 로 시작하는 줄은 T-Deck이 거부합니다");
    t = utf8Truncate(t, LINE_MAX_BYTES);
    await bleManager.writeCharacteristicWithResponseForDevice(this.deviceId, TDECK_SVC, TDECK_TX, utf8ToB64(t));
    this.ev.txDone();
  }

  async command(cmd: string): Promise<void> {
    if (cmd === 'SYNC_CLOCK') {
      await bleManager.writeCharacteristicWithResponseForDevice(
        this.deviceId, TDECK_SVC, TDECK_CTL, utf8ToB64('T' + Math.floor(Date.now() / 1000)),
      );
    }
  }

  private onStatus(raw: string) {
    useStore.getState().setLink(this.deviceId, { tdeck: parseTDeckStatus(raw) });
    this.ev.statusChanged();
  }

  private onNoteMeta(meta: string) {
    this.ev.log('sys', '🎙 ' + meta);
    this.note = { meta, parts: [], total: 0 };
  }

  private onNotePiece(b: Uint8Array) {
    if (b.length < 2 || !this.note) return;
    const seq = b[0]; const total = b[1];
    this.note.total = total;
    this.note.parts[seq] = b.slice(2);
    if (this.note.parts.filter(Boolean).length === total) {
      const size = this.note.parts.reduce((n, p) => n + p.length, 0);
      this.noteCount++;
      useStore.getState().setLink(this.deviceId, { noteCount: this.noteCount });
      this.ev.log('sys', `🎙 음성 노트 수신 완료 ${size} B — 폰 디코드는 이후 버전`);
      this.note = null;
    }
  }
}

export const tdeckBytes = (s: string) => utf8Encode(s).length;
