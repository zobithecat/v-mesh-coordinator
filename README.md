# V-Mesh — LoRa 메시 코디네이터 (iOS / Android)

`t-deck-os/docs/console.html`(T-Deck BLE 게이트웨이 콘솔)과 `pager-lora-seeeed/docs/index.html`
(차량 페이저 Bluefy 대시보드)를 **하나의 네이티브 앱**으로 합친 것. Bluefy 없이 폰 자체 BLE로 붙고,
앱이 꺼져 있어도(백그라운드) 연결을 유지하며 푸시 알림을 보낸다.

| 기능 | 구현 |
|------|------|
| 두 장치 동시 지원 | GATT `7e4c0001…`(T-Deck, 봉투 라인 투명 패스스루) / NUS `6e400001…`(차량 페이저, JSON 라인) 자동 판별 |
| 백그라운드 연결 | iOS `bluetooth-central` + CoreBluetooth 상태 복원(`restoreStateIdentifier`), Android 포그라운드 서비스(`connectedDevice`) |
| 자동 재연결 | 한 번 붙은 장치는 저장 → 앱 시작·끊김 시 타임아웃 없는 pending connect (iOS) / `autoConnect` (Android) |
| 새 노드 발견 → 푸시 + 지도 핀 | 처음 들리는 routing id마다 알림 1회, 발견 순간의 폰 위치에 핀. `!RB` 라우터는 비콘의 lat/lon 우선 |
| heartbeat 유실 → 푸시 | 노드별 마지막 프레임 후 **5분**(설정 2/5/10분) 무음이면 "연결 끊김" 알림, 다시 들리면 "복귀" 알림 |
| 재난경보 `!AL` | time-sensitive 알림 + 배너. `mtype=T` 훈련은 조용히 표시 (PROTOCOL §5 v1.9) |
| 채팅 | L2 `[SOF]`…`[EOF]` 송수신. T-Deck 60 B/줄, 차량 페이저 480 B |
| 콘솔 | 메시 라인 원문 (비콘·중복 숨김 토글) |
| 필드 실험 런 | 실험 탭: 송신 폰이 `!TX` 프로브 n개를 쏘고 수신 폰이 패킷 단위 로그(RSSI/SNR/홉/거리)로 PDR·누락·자가회복 시간을 계산, 런별 CSV. 절차는 `docs/field-test/RUNBOOK.md` |
| 근접 비프 | 고른 노드의 직접 RSSI가 셀수록 빨라지는 가이거 비프 (설정) |
| 링크 점검 | 더보기 → 링크 점검: 주소지정 `PING` n회, PONG의 양방향 RSSI/SNR로 홉 마진 판정 (BLE v1.5, PROTOCOL §10 v1.26) |
| 비상 (SOS) | 🆘 프리셋 2단계 확인 → 노드가 `!EM`·`!SOS` (BLE v1.5 `SOS`), 모든 화면 상단 배너에 프로파일·남은 시간·받은 호출, 정상 복귀/호출 끝 버튼 |
| 개인 메시지 | 채팅의 "→ 노드" 칩으로 `MSG @<dst>` 1프레임 유니캐스트, 영수증(도달 확인/미도달) 버블 (BLE v1.6, PROTOCOL v1.27) |

프로토콜 정본: `gopher-over-lora/lora/PROTOCOL.md` **v1.23**. 폰 쪽 엔드포인트 구현은
`src/protocol/` (봉투 §4 · 클래스 §5 · dedup §7 · 재조립 idle 20 s v1.19 · 홉 산술 §10).

## 구조

```
App.tsx                     탭(상태/주변/지도/채팅/더보기) + 부트스트랩(알림·위치 권한, BLE 시작, 워치독)
index.ts                    notifee 포그라운드 서비스 러너 등록, 백그라운드 태스크 정의
src/protocol/               순수 TS, RN 의존 없음 — 호스트 테스트 대상
  envelope.ts               R|src|pktid|ttl|payload 파싱·grammar 검증·터미네이터 strip·hops
  dedup.ts                  (src,pktid) 링 256
  l1.ts                     !CAR / !RB / !RS / !FS / !AL / !AIR / !POS / !TM / !TX 파서, LiPo OCV 곡선
  pdr.ts                    런 산술: PDR·누락·중복, 릴레이 OFF → 복구 시간
  mesh.ts                   MeshEngine: L0/L1/L2 분류, src별 프레임 재조립, !! escape, [NL]
  tdeckStatus.ts            T-Deck Status 특성 문자열 파서
src/ble/
  uuids.ts  codec.ts        UUID, base64⇄UTF-8(스트리밍 디코더)
  manager.ts                BleManager 싱글턴 (iOS 상태 복원)
  link.ts                   MeshLink 인터페이스 + 이벤트
  tdeckLink.ts              RX notify → MeshEngine, Status read(본딩 강제)·notify, Note blob, CTL 'T<epoch>'
  vehicleLink.ts            NUS JSON 라인 (hello/st/nodes/node/msg/al/bcn/txdone/pong/err), GET/MSG/ID/BCN
  connection.ts             ConnectionManager: 스캔, 종류 판별, 자동 재연결 루프, 포그라운드 서비스 on/off
src/services/
  coordinator.ts            링크 이벤트 → 스토어/알림/지도 핀 (새 노드·복귀·경보·채팅)
  notifications.ts          notifee 채널, 알림 함수, Android 포그라운드 서비스
  watchdog.ts               N분 무음 → 노드 끊김 판정 (15 s 주기)
  background.ts             expo-background-task: 앱이 깨어 있지 않을 때의 끊김 판정 폴백
  location.ts               핀용 위치 (last known → 8 s 제한 fresh fix)
  runner.ts                 런 송신기: 간격마다 !TX 프로브 — 펌웨어 PROTOCOL ≥ 1.26이면 TX verb(1프레임), 아니면 채팅 본문 — keep-awake, 백그라운드 일시정지 마커
  runlog.ts                 런 CSV (메타 # 줄 + rx/marker 행), 자동 런 ID
  proximity.ts              가이거 비프 (expo-audio, RSSI → 주기)
src/store/                  zustand + AsyncStorage persist (장치·노드·메시지·경보·설정)
src/ui/                     화면과 공용 컴포넌트
plugins/withNotifeeForegroundService.js   AndroidManifest에 connectedDevice 포그라운드 서비스 선언
test/protocol.test.ts       프로토콜 호스트 테스트 (`npm test`)
```

## 빌드

Expo **CNG**(prebuild) 프로젝트. `ios/`·`android/`는 생성물이라 gitignore. BLE가 들어가므로 **Expo Go로는 안 되고** dev client를 직접 빌드해야 한다.

```bash
npm install
npm run typecheck && npm test          # TS 검사 + 프로토콜 테스트
npx expo prebuild                      # ios/ android/ 생성 (+ pod install)
```

iOS (실기기 필요 — 시뮬레이터엔 BLE 없음):
```bash
npx expo run:ios --device              # 또는 ios/VMesh.xcworkspace를 Xcode로 열어 서명 후 실행
```
Android:
```bash
npx expo run:android                   # 또는 cd android && ./gradlew assembleDebug
```

- iOS 번들 id `kr.co.vendit.vmesh`, Android 패키지 동일. 서명 팀은 Xcode에서 지정.

### iOS 릴리즈 빌드 (standalone, Metro 없이)

JS 번들을 앱 안에 넣은 Release 구성. 개발 런처·Fast Refresh·디버그 단정(assert)이 전부 빠지므로
평소 쓰는 앱은 이걸로 설치한다. Apple Development 인증서(무료 계정)로도 되지만 7일마다 재서명이 필요하고,
유료 계정이면 TestFlight/Ad Hoc으로 배포한다.

```bash
xcodebuild -workspace ios/VMesh.xcworkspace -scheme VMesh -configuration Release -sdk iphoneos \
  -destination 'generic/platform=iOS' -derivedDataPath .build-ios-release \
  DEVELOPMENT_TEAM=<TEAM_ID> -allowProvisioningUpdates build
xcrun devicectl device install app --device <UDID> .build-ios-release/Build/Products/Release-iphoneos/VMesh.app
xcrun devicectl device process launch --device <UDID> kr.co.vendit.vmesh
```

`xcrun devicectl list devices`로 UDID, `security find-identity -v -p codesigning`으로 팀 id를 확인한다.
Android는 `cd android && ./gradlew assembleRelease` (서명 키스토어 필요).
- Android 지도는 Google Maps 키가 필요: `app.json` → `android.config.googleMaps.apiKey`. iOS는 Apple Maps라 키 불필요.
- Java 17+ (이 Mac은 zulu-21), Android SDK 36.

## 장치 쪽 전제

- **T-Deck**: Settings ▸ "폰 게이트웨이(BLE)" 켬 → 재부팅. 첫 연결 때 T-Deck 화면의 6자리 패스키를 폰 페어링 창에 입력(본딩 필수, `BLE_GATEWAY.md` §3). 이후 자동 재연결.
- **차량 페이저**: 기본 열림(`VEH_BLE_PASSKEY 0`). 주차 슬립 중엔 3분마다 15 s만 광고하므로 검색이 안 잡히면 T-Deck Range에서 `P01` 주소지정 PING을 쏴 깨우거나 다음 창을 기다린다.

## 백그라운드 동작 메모

- **iOS**: 구독 중인 특성에 notify가 오면 OS가 앱을 깨워 JS를 수 초 돌린다. HB(60 s)·상태(2~5 s)가 계속 오므로 실질적으로 상시 처리된다. 장치가 범위를 벗어나면 끊김 알림 후 pending connect가 남아 있다가 다시 보이면 자동 연결(OS가 앱을 relaunch, `restoreStateFunction`에서 재부착).
- **Android**: 장치가 하나라도 "자동연결"이면 포그라운드 서비스 알림이 떠 있고 JS가 살아 있다. 배터리 최적화 예외는 제조사 UI에서 사용자가 켜야 안정적이다.
- **끊김 판정**: 워치독 15 s + 앱 활성화 시 즉시 + OS 백그라운드 태스크(≥15분 간격) 폴백. 노드 `lastSeen`은 어떤 프레임이든(HB뿐 아니라) 갱신한다 — 스펙상 relay는 아무것도 내보내지 않으므로 목록에 없는 게 정상(§1).

## 필드 실험 런 모드

`docs/field-test/RUNBOOK.md`에 두 폰 절차·CSV 병합·한계가 있다. 핵심만:

- 프로브 `!TX\t<run>\t<seq>\t<ts>\t<lat>\t<lon>\t<pwr>` 는 **PROTOCOL.md §5에 아직 없는 타입**이다(추가 제안). 펌웨어 어디에도 L1 송신 verb가 없어 폰은 이 줄을 **L2 채팅 본문**으로 보낸다 — 공중에선 `[SOF]` · `[<id>] !TX…` · `[EOF]` 3프레임. 수신 측은 발신자 접두를 벗긴 본문이 `!TX`면 채팅이 아니라 패킷 로그로 보낸다.
- 송신 역할은 Profile B(마스크 노드/페이저) 링크만: T-Deck TX 특성은 `!`로 시작하는 줄을 거부한다.
- **iOS 한계**: 송신 런은 JS 타이머라 앱이 백그라운드로 가면 멈춘다. 런 중엔 화면을 켜 두고(앱이 keep-awake를 잡는다) 전환하면 마커가 남고 복귀 시 이어서 보낸다.
- 런 중엔 발자국이 매 프레임 기록(노드당 3,000)되고 노드 끊김 알림은 로그로만 남는다. 설정의 "필드 모드"는 채팅 탭·!AL 배너·데드맨 알림을 끈다.

### 펌웨어 요구사항 (앱이 기대하는 것, 아직 없음)

| verb | 왜 |
|---|---|
| `PWR <dBm>` (Profile B) | 런별 TX 출력. 지금은 `CONFIG_APP_LORA_TX_POWER` 컴파일 상수라 노드가 `err`로 답하고 앱은 배너로 알린다. 응답은 `cfg {"pwr":14,"applied":"now"}` 형태를 기대 |
| `L1 <line>` (Profile B) / T-Deck TX의 `!TX` 허용 | 프로브를 진짜 L1 한 프레임으로 보내 공중 시간을 1/3로. 지금은 3프레임 채팅 |
| (권장) 노드 측 최근 N개 `(seq, rssi, snr, hops)` 링버퍼 + 재연결 시 덤프 | BLE가 끊긴 구간의 수신 손실 방지. 페이저의 메시지 history replay가 지금 이 역할을 부분적으로 한다(앱은 replay를 2분 창에서 중복 제거) |

## 아직 안 한 것

- 음성 노트(T-Deck Note blob)는 수신·카운트만 하고 codec2 디코드는 하지 않는다 (`BLE_GATEWAY.md` v2).
- 폰 PTT(v3), 뉴스/북 플레인 UI.
- 실기기 검증: 이 세션은 Mac에서 타입 검사·프로토콜 테스트·네이티브 컴파일까지만 확인했다.
