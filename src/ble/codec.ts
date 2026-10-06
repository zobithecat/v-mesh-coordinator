// base64 ⇄ bytes ⇄ UTF-8 without relying on Buffer. Hermes ships atob/btoa.

export function b64ToBytes(b64: string): Uint8Array {
  const bin = globalThis.atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function bytesToB64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return globalThis.btoa(bin);
}

export function utf8Encode(s: string): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < s.length; i++) {
    let c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      const d = s.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) { c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00); i++; }
    }
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return Uint8Array.from(out);
}

/** Streaming UTF-8 decoder: bytes split across BLE fragments never break a Korean syllable. */
export class Utf8Stream {
  private pending: number[] = [];

  decode(bytes: Uint8Array): string {
    const buf = this.pending.length ? Uint8Array.from([...this.pending, ...bytes]) : bytes;
    this.pending = [];
    let out = '';
    let i = 0;
    while (i < buf.length) {
      const b = buf[i];
      let need = 0;
      let cp = 0;
      if (b < 0x80) { cp = b; need = 0; }
      else if ((b & 0xe0) === 0xc0) { cp = b & 0x1f; need = 1; }
      else if ((b & 0xf0) === 0xe0) { cp = b & 0x0f; need = 2; }
      else if ((b & 0xf8) === 0xf0) { cp = b & 0x07; need = 3; }
      else { out += '�'; i++; continue; }
      if (i + need >= buf.length) { this.pending = Array.from(buf.slice(i)); break; }
      let bad = false;
      for (let k = 1; k <= need; k++) {
        const cb = buf[i + k];
        if ((cb & 0xc0) !== 0x80) { bad = true; break; }
        cp = (cp << 6) | (cb & 0x3f);
      }
      if (bad) { out += '�'; i++; continue; }
      out += String.fromCodePoint(cp);
      i += need + 1;
    }
    return out;
  }

  flush(): string {
    const s = this.pending.length ? '�' : '';
    this.pending = [];
    return s;
  }
}

export const utf8Decode = (bytes: Uint8Array): string => new Utf8Stream().decode(bytes);
export const utf8ToB64 = (s: string): string => bytesToB64(utf8Encode(s));
export const b64ToUtf8 = (b64: string): string => utf8Decode(b64ToBytes(b64));
