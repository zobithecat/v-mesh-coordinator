# [작업 위임] V-Mesh 필드 실험 런(Run) 모드 — 거리·PDR·자가회복 측정

## 역할

너는 이 리포(React Native / Expo CNG / zustand / TypeScript)의 기여자다. 아래 기능을 `feat/field-run` 브랜치에 구현하고 PR을 연다. 착수 전 `README.md`, `src/protocol/l1.ts`, `src/protocol/mesh.ts`, `src/store/types.ts`, `src/store/useStore.ts`, `src/ble/link.ts`, `src/ble/vehicleLink.ts`, `src/services/footprint.ts`, `src/services/exportFile.ts`, `src/ui/screens/StatusScreen.tsx`를 읽고 기존 패턴(L1 파서 구조, store persist 슬라이스, `MeshLink.command()`, `shareTextFile`, `Btn/Card/KV` 컴포넌트)을 그대로 따른다. 새 의존성은 추가하지 않는다(소리는 `expo-av` 또는 notifee 사운드 중 이미 설치된 것, 없으면 `Vibration`만).

## 배경

대진대학교 실외(~1km)에서 마스크 노드(nRF54L15+SX1262 콤보, Profile B)와 LoRa 릴레이로 첫 필드 실험을 한다. 폰 1대 ↔ 노드 1대 BLE 연결. 측정 지표는 계획서 수치 기준이다.

| 지표 | 목표 | 측정 |
|---|---|---|
| 멀티홉 유효 커버리지 | ≥1km | n=100 패킷, 성공률 ≥95% |
| 패킷 성공률(PDR) | ≥99% | 정상 망 |
| 자가회복 시간 | ≤3초 | n=30, 릴레이 강제 OFF → 복구 |

현재 앱은 노드 상태 "최신값 1개"만 들고 있고(`MeshNode`), footprint는 50m/5분 간격 샘플이라 패킷 단위 기록이 없다. 채팅으로만 송신한다. 이걸 **런(Run) 단위의 패킷 로그**로 바꾸는 게 핵심이다.

## 구현 범위 (PR 1개, 커밋은 기능별로 분리)

### 1. 프로토콜 — `!TX` L1 라인 (src/protocol/l1.ts, test/protocol.test.ts)

- 송신 측이 메시로 내보내는 시험 패킷: `!TX\t<run>\t<seq>\t<ts>\t<lat>\t<lon>\t<pwr>`
  - run: 런 ID(영숫자 ≤8), seq: 1부터 정수, ts: 송신 폰 epoch 초, lat/lon: 송신 폰 GPS(없으면 빈 값), pwr: TX dBm(모르면 빈 값)
- `parseL1`에 `TX` 타입 추가. 기존 파서처럼 첫 N탭만 split. 호스트 테스트 3개 이상(정상·필드 누락·잘못된 seq).
- 패킷 크기는 30바이트 안쪽으로 유지(T-Deck 60B/줄 제한 고려).

### 2. 스토어 — 런과 패킷 로그 (src/store/types.ts, useStore.ts)

```ts
interface Run {
  id: string; startedAt: number; endedAt?: number;
  role: 'tx' | 'relay' | 'gw' | 'observer';
  via: string;                 // 이 폰이 붙은 deviceId
  plan: { count: number; intervalMs: number; sizeB: number; pwrDbm: number | null };
  ntpOffsetMs: number | null;  // 런 시작 시 1회
  note: string;                // 지점·날씨·안테나 높이 등 자유 메모
}
interface RxSample {           // 수신 측에서 !TX 하나당 1건
  run: string; seq: number; txTs: number; rxAt: number;
  rssi: number | null; snr: number | null; hops: number;
  txLat: number | null; txLon: number | null;
  rxLat: number | null; rxLon: number | null; distM: number | null;  // haversine(geo.ts)
  via: string;
}
interface RunMarker { run: string; at: number; kind: 'relay_off' | 'relay_on' | 'recovered' | 'note'; text?: string }
```
- 슬라이스: `runs: Record<string, Run>`, `rxLog: RxSample[]`, `markers: RunMarker[]`, `activeRunId: string | null`
- 액션: `startRun`, `endRun`, `addRx`, `addMarker`, `clearRun(id)`. persist 포함. rxLog는 런당 최대 2,000건.
- 런이 active일 때만 `addRx`가 쌓인다. `coordinator.ts`에서 `!TX` 수신 시 `addRx` 호출(수신 폰 위치는 `location.ts`의 last-known, 송신 lat/lon이 있으면 `haversineM`으로 거리).

### 3. 송신 — 런 실행기 (src/services/runner.ts 신규)

- `startTx(run)`: `plan.intervalMs`마다 seq 증가시키며 `link.sendChat()`이 아니라 **L1 라인으로** `!TX…`를 내보낸다. 기존 `MeshLink`에 L1 송신 경로가 없으면 `sendChat` 대신 `command('TXL1 …')` 같은 CTL을 추가하지 말고, `vehicleLink.send('MSG …')`와 같은 경로로 payload 앞에 `!`를 붙여 보내되 mesh.ts의 `!!` escape 규칙과 충돌하지 않게 처리한다(어느 쪽인지 코드 읽고 결정, PR 설명에 근거 적을 것).
- `plan.count`에 도달하면 자동 종료. 앱이 백그라운드로 가면 iOS 타이머가 멈추므로 **송신 런 중엔 화면 꺼짐 방지**(`expo-keep-awake`가 있으면 사용, 없으면 UI에 "화면 유지" 경고).
- GPS는 패킷마다 `location.ts`로 갱신(8s fix 제한 그대로).

### 4. 수신 — PDR 계산 (src/services/pdr.ts 신규, 순수 TS, 테스트 포함)

- `pdr(run, samples, expectedCount)` → `{ received, expected, pdr, missing: number[], dupes: number }`
- `recoveryTimes(run, markers, samples)` → `relay_off` 마커 이후 **첫 수신 `rxAt` − 마커 `at`** 배열(ms). `recovered` 마커가 있으면 그걸 우선.

### 5. UI — 런 탭 (src/ui/screens/RunScreen.tsx 신규, App.tsx 탭 추가)

상단 카드: 런 ID(자동 `R`+MMDD+순번, 편집 가능) · 역할 선택(tx/relay/gw/observer) · count(기본 100)/interval(기본 1000ms)/size/pwr · 메모 · **시작/정지**.
실시간 카드(수신 역할): `received/expected`, **PDR %**(≥99 초록 / ≥95 노랑 / 미만 빨강), 최근 RSSI/SNR, 현재 거리(m), 누락 seq 목록(접기).
마커 버튼 3개: **릴레이 OFF** · **복구 확인** · 메모(텍스트 입력). 누를 때 타임스탬프.
자가회복 카드: `recoveryTimes` 평균·최대·n, ≤3,000ms 초록.
하단: **런 CSV 내보내기**(`shareTextFile` 재사용) — 파일 2개를 하나의 CSV로: 메타 헤더 주석(`# run,role,via,plan,ntpOffset,note`) + rxLog 행 + markers 행(kind='marker').
런 목록: 과거 런 선택 → 같은 화면 읽기 전용.

### 6. 근접 비프 (src/services/proximity.ts 신규)

- 설정에 `gwBeep: { enabled: boolean; nodeId: string | null; rssiOn: number; rssiOff: number }` (기본 -70 / -75, 히스테리시스).
- 지정 노드 프레임의 RSSI가 `rssiOn` 이상이면 1회 비프+진동, `rssiOff` 아래로 내려가면 재무장. 5초 내 재발 금지.
- Settings에 토글·노드 선택·임계치 슬라이더.

### 7. 런 중 동작 조정

- `footprint.ts`: `activeRunId`가 있으면 `FOOT_MIN_MOVE_M`/`FOOT_MIN_GAP_MS` 무시하고 매 프레임 기록(상한 `FOOT_MAX_PER_NODE`는 런 중 3,000으로).
- `watchdog.ts`/`deadman.ts`: 런 중엔 "노드 끊김" 알림 억제(로그만).
- `StatusScreen`에 TX 출력 버튼 추가: `command('PWR <dBm>')` — **펌웨어가 PWR CTL을 아직 안 받을 수 있으므로** 응답(`err`)이 오면 토스트로 알리고 UI는 유지. README에 펌웨어 쪽 요구사항으로 적어둘 것.

### 8. 숨김 (삭제 아님)

- 설정에 `fieldMode: boolean`. 켜면 채팅 탭 숨김, !AL 배너 끔, 데드맨 알림 끔. 기본 false.

## 완료 기준

- [ ] `npm run typecheck && npm test` 통과, 새 테스트: l1 `!TX` 파서, `pdr`, `recoveryTimes`
- [ ] 두 폰 시나리오를 README `docs/field-test/RUNBOOK.md`에 기술: TX 폰 런 시작 → GW 폰 같은 런 ID로 observer 시작 → 100패킷 후 PDR 표시 → CSV 내보내기 → 두 CSV 병합 방법(seq 기준)
- [ ] 런 중 iOS 백그라운드 전환 시 송신이 멈추는 한계를 README에 명시
- [ ] 펌웨어 요구사항 섹션: `PWR` CTL, (권장) 노드 측 최근 N개 (seq,rssi,snr,hops) 링버퍼와 재연결 시 덤프 — BLE 끊김 구간 손실 방지
- [ ] 기존 기능(채팅·footprint·CS 보정·알림) 회귀 없음

## 작업 원칙

- 금액·시간은 정수(ms, epoch). 거리는 `geo.ts` haversine만 사용.
- 수신 폰 GPS가 없어도 샘플은 기록한다(distM null).
- 프로토콜 정본은 `gopher-over-lora/lora/PROTOCOL.md`(별도 리포, 비공개). 이 리포엔 없으니 `!TX` 포맷은 위 정의를 따르고 PR 설명에 "PROTOCOL.md §5에 추가 제안"으로 명시한다.
- 추측으로 펌웨어 동작을 가정하지 말 것. CTL 응답 형식은 `vehicleLink.ts`의 relay/ttl 처리를 따라 `err`/echo로 판단.

## 착수 전 질문 (1회)

1. 송신 L1 라인 경로 — `MeshLink`에 L1 송신 API를 새로 두는 게 맞는지, `sendChat`에 `!` prefix로 보내도 노드가 L1로 중계하는지(펌웨어 확인 필요)
2. 비프 사운드 — 이미 설치된 오디오 라이브러리가 있는지, 없으면 진동만으로 갈지
3. 런 CSV를 iOS 파일 앱에 바로 저장할지 Share sheet만으로 충분한지
