// Host-side protocol checks, mirroring pager-lora-seeeed/tools/hosttest. Run: npm test
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { parseEnvelope, hopsFor, stripTerminator } from '../src/protocol/envelope';
import { DedupRing } from '../src/protocol/dedup';
import { parseAL, parseCar, parseRB, battPct, splitTabs } from '../src/protocol/l1';
import { MeshEngine, splitSenderPrefix, utf8Truncate } from '../src/protocol/mesh';
import { parseTDeckStatus } from '../src/protocol/tdeckStatus';
import { Utf8Stream, utf8Encode } from '../src/ble/codec';

test('envelope grammar (§4)', () => {
  const e = parseEnvelope('R|P01|4112873719|3|!CAR\tP01\tPH\t61.2\t20.0\t-\t3910\t1240\t3\n');
  assert.ok(e);
  assert.equal(e.src, 'P01'); assert.equal(e.pktid, 4112873719); assert.equal(e.ttl, 3);
  assert.equal(e.payload, '!CAR\tP01\tPH\t61.2\t20.0\t-\t3910\t1240\t3');
  assert.equal(parseEnvelope('R|P01|1|83|HB'), null);       // ttl > 3
  assert.equal(parseEnvelope('R|p01|1|3|HB'), null);        // src grammar
  assert.equal(parseEnvelope('R|PAAA|1|3|HB'), null);
  assert.equal(parseEnvelope('garbage'), null);
  assert.equal(stripTerminator('x\r\n\0'), 'x');
  const p = parseEnvelope('R|TFF|7|3|a|b|c');
  assert.equal(p?.payload, 'a|b|c');                        // 5th field opaque
});

test('hop arithmetic (§10)', () => {
  assert.equal(hopsFor('TEXT', 3), 0); assert.equal(hopsFor('TEXT', 2), 1); assert.equal(hopsFor('PONG', 1), 2);
  assert.equal(hopsFor('HB', 1), 0); assert.equal(hopsFor('RB', 2), -1);
});

test('dedup ring (§7)', () => {
  const d = new DedupRing(4);
  assert.equal(d.seen('P01', 1), false); assert.equal(d.seen('P01', 1), true);
  for (let i = 2; i <= 5; i++) d.seen('P01', i);
  assert.equal(d.seen('P01', 1), false); // evicted after 4 newer keys
});

test('L1 parsers', () => {
  const c = parseCar('P01\tPHL\t61.2\t20.0\t-\t3690\t1240\t3');
  assert.ok(c); assert.equal(c.parked, true); assert.equal(c.hot, true); assert.equal(c.low, true);
  assert.equal(c.hpa, null); assert.equal(c.vbatMv, 3690); assert.equal(battPct(3690), 10); assert.equal(battPct(4200), 100);
  const rb = parseRB('NBA\tK7\tA1B2\t-\t37.5\t127.0\t3\t서편 홀\t더보기');
  assert.equal(rb.lat, 37.5); assert.equal(rb.room, '서편 홀\t더보기');
  const al = parseAL('K71A\tT\t7\t3\t30\t-\t-\t3층화재\t서쪽계단 대피');
  assert.equal(al.mtype, 'T'); assert.equal(al.sev, 7); assert.equal(al.expMin, 30); assert.equal(al.text, '3층화재\t서쪽계단 대피');
  assert.equal(parseAL('X\tZ\t5\t0\t-\t-\t-\ttext').mtype, 'A'); // unknown → A
  assert.deepEqual(splitTabs('a\tb\tc', 1), ['a', 'b\tc']);
});

test('MeshEngine: L2 reassembly per src, escape, [NL], L1 mid-frame, idle expiry', () => {
  let now = 1_000_000;
  const msgs: Array<{ text: string; src: string; partial: boolean }> = [];
  const l1: string[] = [];
  const touches: string[] = [];
  const eng = new MeshEngine({
    onMessage: (text, info, partial) => msgs.push({ text, src: info.src, partial }),
    onL1: (type) => l1.push(type),
    onNodeTouch: (id, p) => touches.push(`${id}:${p.lastType}`),
  }, () => now);
  let pk = 100;
  const send = (src: string, line: string, ttl = 3) => eng.feed(`R|${src}|${pk++}|${ttl}|${line}`);
  send('TFF', '[SOF]');
  send('P01', '[SOF]');                 // interleaved sender
  send('TFF', '[TFF] 안녕');
  send('P10', '!RB\tNBA\tK7\t-\t-\t-\t-\t-\t-', 1);   // L1 inside open frames: out-of-band
  send('P01', '!!알림 아님');            // escaped user chunk
  send('TFF', '[NL]두번째줄');
  send('TFF', '[EOF]');
  send('P01', '[EOF]');
  assert.equal(l1.length, 1);
  assert.deepEqual(msgs, [
    { text: '[TFF] 안녕\n두번째줄', src: 'TFF', partial: false },
    { text: '!알림 아님', src: 'P01', partial: false },
  ]);
  // duplicate copy via relay (same src/pktid, lower ttl) is dropped
  const before = msgs.length;
  eng.feed(`R|TFF|100|2|[SOF]`);
  assert.equal(eng.stats.dup, 1);
  // idle expiry delivers partial text
  send('TFF', '[SOF]'); send('TFF', '잘린 메시지');
  now += 21_000; eng.tick();
  assert.equal(msgs.length, before + 1);
  assert.equal(msgs[msgs.length - 1].partial, true);
  assert.equal(msgs[msgs.length - 1].text, '잘린 메시지');
  // HB touches the node table with its display id
  send('P00', 'HB\t맛밤\trssi=-70', 1);
  assert.ok(touches.includes('P00:HB'));
  assert.equal(eng.stats.bad, 0);
  eng.feed('not an envelope');
  assert.equal(eng.stats.bad, 1);
});

test('helpers', () => {
  assert.deepEqual(splitSenderPrefix('[맛밤] 안녕하세요'), { name: '맛밤', body: '안녕하세요' });
  assert.deepEqual(splitSenderPrefix('그냥 텍스트'), { name: null, body: '그냥 텍스트' });
  const t = utf8Truncate('가나다라마바사아자차카타파하가나다라마바사아자차', 60);
  assert.ok(utf8Encode(t).length <= 60 && utf8Encode(t).length >= 58);
  const st = parseTDeckStatus('rssi=-61 snr=9.5 home=P10 txq=0 ok=12 bad=1 noise=3 mtu=185');
  assert.equal(st.rssi, -61); assert.equal(st.snr, 9.5); assert.equal(st.home, 'P10'); assert.equal(st.mtu, 185);
  // streaming UTF-8 across a fragment boundary inside a Korean syllable
  const bytes = utf8Encode('{"t":"msg","text":"안녕"}\n');
  const s = new Utf8Stream();
  const cut = bytes.indexOf(0xec) + 1; // first byte of '안' then split
  const out = s.decode(bytes.slice(0, cut)) + s.decode(bytes.slice(cut));
  assert.equal(out, '{"t":"msg","text":"안녕"}\n');
});

import { haversineM, fmtDist } from '../src/protocol/geo';
test('geo: 신논현역 → 논현역 ≈ 0.95 km', () => {
  const d = haversineM(37.5045, 127.0250, 37.5110, 127.0215);
  assert.ok(d > 700 && d < 1000, String(d));
  assert.equal(haversineM(37.5, 127.0, 37.5, 127.0), 0);
  assert.equal(fmtDist(d), `${Math.round(d)} m`);
  assert.equal(fmtDist(1500), '1.50 km');
  assert.equal(fmtDist(42.4), '42 m');
});

import { parseTx, formatTx } from '../src/protocol/l1';
import { pdr, pdrWindow, recoveryTimes, recoveryStats } from '../src/protocol/pdr';
import { parseSos } from '../src/protocol/l1';
test('pdrWindow: late start / early stop are not losses; !SOS parser', () => {
  const s = (seq: number) => ({ run: 'A', seq, rxAt: seq * 1000 });
  const w = pdrWindow('A', [s(6), s(7), s(9), s(11)]);
  assert.equal(w.from, 6); assert.equal(w.to, 11); assert.equal(w.expected, 6); assert.equal(w.received, 4);
  assert.deepEqual(w.missing, [8, 10]);
  assert.equal(pdrWindow('A', []).expected, 0);
  const c = parseSos('P50\tA\t37.86748\t127.15931\t78\tTRAPPED 2F');
  assert.deepEqual(c, { id: 'P50', alarm: 'A', lat: 37.86748, lon: 127.15931, batt: 78, text: 'TRAPPED 2F' });
  assert.deepEqual(parseSos('P50\tB\t-\t-\t-\t'), { id: 'P50', alarm: 'B', lat: null, lon: null, batt: null, text: '' });
  assert.equal(parseSos(''), null);
});
test('!TX probe: round trip, missing fields, bad seq', () => {
  const line = formatTx({ run: 'R1012A', seq: 7, ts: 1760000000, lat: 37.87654, lon: 127.12345, pwr: 14 });
  assert.equal(line, '!TX\tR1012A\t7\t1760000000\t37.87654\t127.12345\t14');
  assert.ok(utf8Encode(line).length + '[P50] '.length <= 60, 'one 60 B chunk with a short sender prefix');
  const p = parseTx(line.slice(4));
  assert.deepEqual(p, { run: 'R1012A', seq: 7, ts: 1760000000, lat: 37.87654, lon: 127.12345, pwr: 14 });
  // unknown fields go out as '-' (v1.26 as merged) and both '-' and empty parse as null
  assert.equal(formatTx({ run: 'R1', seq: 1, ts: null, lat: null, lon: null, pwr: null }), '!TX\tR1\t1\t-\t-\t-\t-');
  assert.deepEqual(parseTx('R1\t1\t-\t-\t-\t-'), { run: 'R1', seq: 1, ts: null, lat: null, lon: null, pwr: null });
  // no fix, no power: empty fields → null
  assert.deepEqual(parseTx('R1\t1\t1760000000\t\t\t'), { run: 'R1', seq: 1, ts: 1760000000, lat: null, lon: null, pwr: null });
  assert.deepEqual(parseTx('R1\t2'), { run: 'R1', seq: 2, ts: null, lat: null, lon: null, pwr: null });
  // bad seq / run
  assert.equal(parseTx('R1\t0'), null);
  assert.equal(parseTx('R1\t-3'), null);
  assert.equal(parseTx('R1\tabc'), null);
  assert.equal(parseTx('R1'), null);
  assert.equal(parseTx('too-long-id\t1'), null);
  // out-of-range coordinates are dropped, the packet is kept
  assert.equal(parseTx('R1\t3\t1\t95.0\t127.0\t')?.lat, null);
});

test('pdr: distinct seqs, missing list, dupes, extras', () => {
  const s = (seq: number, rxAt = seq * 1000, run = 'A') => ({ run, seq, rxAt });
  const r = pdr('A', [s(1), s(2), s(2, 2500), s(4), s(7), s(1, 99_000, 'B')], 5);
  assert.equal(r.received, 3); assert.equal(r.expected, 5);
  assert.deepEqual(r.missing, [3, 5]);
  assert.equal(r.dupes, 1); assert.equal(r.extra, 1);
  assert.ok(Math.abs(r.pdr - 0.6) < 1e-9);
  assert.equal(pdr('A', [], 0).pdr, 0);
  assert.equal(pdr('A', [s(1)], 1).pdr, 1);
});

test('recoveryTimes: first rx after relay_off, recovered marker wins, open outage skipped', () => {
  const rx = [1000, 2000, 3000, 9000, 10000, 20500].map((rxAt, i) => ({ run: 'A', seq: i + 1, rxAt }));
  const markers = [
    { run: 'A', at: 3500, kind: 'relay_off' as const },   // next rx 9000 → 5500
    { run: 'A', at: 10500, kind: 'relay_off' as const },  // recovered marker at 12000 → 1500 (rx at 20500 ignored)
    { run: 'A', at: 12000, kind: 'recovered' as const },
    { run: 'A', at: 21000, kind: 'relay_off' as const },  // nothing after it yet
    { run: 'B', at: 100, kind: 'relay_off' as const },    // other run
  ];
  assert.deepEqual(recoveryTimes('A', markers, rx), [5500, 1500]);
  assert.deepEqual(recoveryStats([5500, 1500]), { n: 2, meanMs: 3500, maxMs: 5500 });
  assert.deepEqual(recoveryStats([]), { n: 0, meanMs: null, maxMs: null });
});
