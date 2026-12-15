# 배움누리 통합 시스템 관제탑 (bmn-monitor)

배틀링고 · 영고 · 말문클릭 · 플레이온과 공통 AI·성우·DB 엔진이 지금 작동하는지
한눈에 보는 관제탑입니다. 폰 홈 화면에 **앱으로 설치**해서 씁니다.

- 앱 주소: <https://henry88587113-tech.github.io/bmn-monitor/>
- 설치: 안드로이드 Chrome에서 위 주소를 열고 **📱 앱 설치** 버튼(또는 ⋮ 메뉴 → 앱 설치)

## 왜 younggo-academy 안에 두지 않고 따로 두나

플레이온 앱(`https://henry88587113-tech.github.io/younggo-academy/`)은
manifest 의 `scope` 가 `/younggo-academy/` 라서 폰에 설치되면 그 **하위 경로 전체**가
한 앱의 범위가 됩니다. 그래서 `/younggo-academy/monitor/` 는 Chrome 이
"이미 설치된 앱의 범위 안"으로 보고 **새 앱 설치를 막았습니다**
(앱은 깔려 있다는데 홈 화면에는 아이콘이 없는 상태).

관제탑을 이 저장소의 독립 주소(`/bmn-monitor/`)로 옮겨 scope 를 완전히 분리했습니다.
플레이온 앱과 관제탑 앱은 이제 서로 영향을 주지 않습니다.

## 고치는 곳 (원본)

이 저장소의 파일은 원본을 복사해 배포한 결과입니다.
**수정은 원본에서** 하고 아래 명령으로 다시 배포하세요.

```
younggo-academy/public/monitor/      ← 원본 (index.html · manifest.json · sw.js · snapshot.json · 아이콘)
younggo-academy/scripts/deploy-bmn-monitor.sh   ← 이 저장소로 복사·푸시
```

```bash
cd younggo-academy
bash scripts/deploy-bmn-monitor.sh
```

`manifest.json` 의 `id` · `start_url` · `scope` 는 이 저장소 기준
(`/bmn-monitor/`, `./`)입니다. 다른 주소로 옮기면 이 세 값을 함께 바꿔야 합니다.

## 옛 주소

`https://henry88587113-tech.github.io/younggo-academy/monitor/` 로 들어오면
`younggo-academy` 의 gh-pages 배포가 넣어 두는 안내 페이지가 이 주소로 넘겨 줍니다.

## 실전 플레이 로봇 · 사용자 오류 연동 (2026-12-15 추가)

관제탑은 이제 두 가지를 더 봅니다.

1. **🤖 실전 플레이 로봇** — `play-robot.json` 을 읽어 사이트별 🟢/🔴.
   로봇은 4개 사이트를 실제로 열어 방을 만들고, 걷고, 문제를 풀고, 일부러 틀려 5초 잠금을 확인하고,
   새로고침까지 합니다. 실패가 1건이라도 있으면 관제탑 상단이 🔴 로 바뀝니다.
   매일 06:00(KST) 예약 작업이 `robot/play-robot.mjs` 를 돌려 이 파일을 갱신합니다.
   손으로 돌리려면:

   ```bash
   node robot/play-robot.mjs            # 4개 사이트 모두 (약 4분)
   node robot/play-robot.mjs younggo    # 한 사이트만
   PLAY_ROBOT_MERGE=1 node robot/play-robot.mjs malmun   # 기존 결과에 합치기
   ```

2. **🐛 실시간 사용자 오류 · 버그 제보** — 4개 사이트가 보낸 오류를 Firestore
   `playon-academy` 의 `runtime_errors`(자동 수집) · `bug_reports`(사용자 신고)에서 읽어 보여 줍니다.
   새 건이 있으면 관제탑 상단에 🔴 가 뜨고, `✅ 이 기기에서 확인 처리` 를 누르면 그 뒤에 들어온 건만 다시 빨간불이 됩니다.
   수집 코드는 각 사이트의 `src/lib/errorReporter.js` 입니다(4개 저장소 공용 복사본).
   단, 고장이 아닌 환경 경고는 빨간불로 세지 않습니다(회색 `무해` 표시).
   - 푸시(FCM) 미지원 브라우저의 `Messaging: This browser doesn't support…` 같은 메시지
     (카톡·인스타 인앱, 헤드리스, 일부 웹뷰 — 사이트 사양이지 고장이 아님)
   - `status` 를 `resolved`·`ignored` 로 정리한 건(해결 처리한 기록)

## 구성

| 파일 | 역할 |
| --- | --- |
| `index.html` | 관제탑 화면 (5개 영역 · 18개 항목 실시간 점검, 모의 고장 테스트) |
| `manifest.json` | PWA 설치 정보 (이름·아이콘·`start_url`·`scope`) |
| `sw.js` | 서비스워커 — 껍데기만 캐시, 점검 대상 요청은 가로채지 않음 |
| `snapshot.json` | 마지막 자동 브라우저 점검 기록 |
| `play-robot.json` | 실전 플레이 로봇(4개 사이트 실플레이) 마지막 결과 |
| `robot/play-robot.mjs` | 실전 플레이 로봇 — 코스 선택 → 시작 → 이동 → 문제 풀이 → 오답 잠금 → 새로고침 |
| `icon-*.png`, `icon.svg` | 앱 아이콘 (192·512·maskable) |
