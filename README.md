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
   로봇은 4개 사이트를 실제로 열어 방을 만들고, 첫 문이 출발 바로 옆이 아닌지·문제 제한시간이 45초 이상인지 확인하고,
   걷고, 문제를 풀고, 첫 문에서 일부러 틀려 **오답 잠금이 1.5초 안에 풀리고 다시 도전되는지** 확인하고, 새로고침까지 합니다.
   이어서 QA/데모 계정으로 로그인해 마이페이지·학습/게임 이력·오답노트(망각곡선)·플레이온 학원 포털을 방문해 콘솔 에러 0건을 확인합니다.
   실패가 1건이라도 있으면 관제탑 상단이 🔴 로 바뀝니다.
   매일 06:00(KST) 예약 작업이 `robot/play-robot.mjs` 를 돌려 이 파일을 갱신합니다.
   손으로 돌리려면:

   ```bash
   node robot/play-robot.mjs            # 4개 사이트 모두 (약 4분)
   node robot/play-robot.mjs younggo    # 한 사이트만
   PLAY_ROBOT_MERGE=1 node robot/play-robot.mjs malmun   # 기존 결과에 합치기
   ```

2. **🐛 실시간 사용자 오류 · 버그 제보** — 4개 사이트가 보낸 오류를 Firestore
   `playon-academy` 의 `runtime_errors`(자동 수집) · `bug_reports`(사용자 신고)에서 읽어 보여 줍니다.
   새 건이 있으면 관제탑 상단에 🔴 가 뜨고, `🧹 전체 확인 처리` 를 누르면 그 뒤에 들어온 건만 다시 빨간불이 됩니다(옆의 `확인 취소` 로 되돌릴 수 있습니다).
   수집 코드는 각 사이트의 `src/lib/errorReporter.js` 입니다(4개 저장소 공용 복사본).
   단, 고장이 아닌 환경 경고는 빨간불로 세지 않습니다(회색 `무해` 표시).
   - 푸시(FCM) 미지원 브라우저의 `Messaging: This browser doesn't support…` 같은 메시지
     (카톡·인스타 인앱, 헤드리스, 일부 웹뷰 — 사이트 사양이지 고장이 아님)
   - `status` 를 `resolved`·`ignored` 로 정리한 건(해결 처리한 기록)

## v2 (2026-12-16) — 이미 고친 사이트가 계속 빨간불이던 문제 근본 수정

증상: 4개 사이트를 고쳐 배포해도 폰의 관제탑이 계속 🔴 (오류 2건) 을 띄웠습니다.
원인이 둘이었고 둘 다 고쳤습니다.

1. **서비스워커가 옛 점검 결과를 캐시로 돌려줌** (`sw.js`)
   - `play-robot.json` · `full-qa.json` · `snapshot.json` 까지 `networkFirst` 캐시에 담겨 있어,
     느리거나 끊긴 순간에 **옛 빨간불**이 그대로 나왔습니다.
   - 이제 `*.json`(실시간 상태)은 서비스워커가 아예 가로채지 않습니다 — 캐시에 저장도, 캐시에서 서빙도 안 함.
   - `VERSION` 을 `bmn-monitor-v2` 로 올려 폰의 앱이 즉시 새 서비스워커로 교체됩니다(옛 껍데기 캐시는 activate 에서 삭제).
2. **다 고쳐 배포해도 옛 `runtime_errors` 가 계속 빨간불** (`index.html`)
   - Firestore 의 `runtime_errors` 는 클라이언트가 `status` 를 `resolved` 로 바꾸기 전까지 `new` 로 남습니다.
     그래서 버그를 고쳐 배포해도 지난 기록이 계속 '새 오류'로 세어졌습니다.
   - 이제 **각 사이트의 지금 라이브 배포 시각(응답의 `Last-Modified`)보다 먼저 난 오류는
     '이전 배포에서 이미 해결됨'으로 자동 분류**해 빨간불에서 뺍니다(카드에 `이전배포` 표시).
     점검할 때마다 배포 시각을 새로 읽으므로, 앞으로는 배포만 하면 옛 오류가 저절로 정리됩니다.
   - **배포 이후에 새로 난 진짜 오류는 그대로 빨간불**입니다(기준보다 뒤 = 살아 있는 오류).
   - `Last-Modified` 를 못 읽은 경우를 위해 `index.html` 의 `FIXED_BEFORE` 표에 사이트별 기준 시각을 둡니다.
   - `🧹 전체 확인 처리` 버튼: 지금까지 쌓인 오류를 한 번에 확인 처리(이 기기 기준, `확인 취소` 로 되돌림).

## 수정·배포 위치 (2026-12-16 기준)

로봇·전 문항 검수 카드가 이 저장소에서 먼저 늘어나면서 **이 저장소(`bmn-monitor`)가 실제 원본**이 됐습니다.
`younggo-academy/public/monitor/` 는 옛 사본이라 그대로 `deploy-bmn-monitor.sh` 를 돌리면 최신 관제탑이 옛 버전으로 덮입니다.
이번에 두 곳을 같은 내용으로 맞춰 두었으니, 앞으로는 **여기서 고치고 커밋·푸시**하면 됩니다.

```bash
git -C bmn-monitor add -A
git -C bmn-monitor commit -m "fix(관제탑): …"
git -C bmn-monitor push origin main
```

## 매일 전 문항 · 1:1·2:2·3:3 자동 검수 (2026-12-16 추가)

같은 새벽 6시 예약 작업에서 두 가지를 더 돌려 `full-qa.json` 에 남기고, 관제탑에
**🧪 매일 전 문항 · 1:1·2:2·3:3 자동 검수** 카드와 점검 영역으로 보여 줍니다.

1. **전 문항 검수 (`robot/qa-questions-robot.mjs`)** — 4개 사이트 공개 저장소의 문제은행을 얇게 받아 와
   모든 문항을 검사합니다(빈 보기/빈 정답·보기 중복·정답-보기 일치·id/문장 중복·게임별 규칙·반말/존댓말 혼용).
   브라우저가 필요 없어 몇 초면 끝나고, 사이트별 검수 문항 수와 PASS/FAIL·문제 예시를 남깁니다.
2. **실전 모드 (`robot/modes-robot.mjs`)** — 배틀링고 방탈출 개인전(1:1)·2:2·3:3 방을 **로그인한 검수 계정**
   (`qa-bl-<모드>-<번호>@test.battlelingo.app`, 1기기 1계정 예외 도메인)으로
   실제로 만들고 정원·팀 분배·시작 가드·정원 초과 차단·시작·중계 연결을 확인한 뒤 **테스트 방을 즉시 삭제**합니다.
   (2026-12-18부터 방탈출 대회/대결은 로그인·회원가입이 필수라 게스트로는 방을 못 만듭니다. 검수 계정이 없으면 첫 실행에 회원가입으로 만들고, 그 뒤에는 로그인만 합니다.)
   영고·말문클릭·플레이온은 일반 학습 게임을 1문제씩 실제로 풀어 봅니다.
   화면 요소는 `data-testid`(영고·플레이온 `fillblank-option-*`·`game-option-*`·`game-feedback`·`game-next`,
   말문클릭 보기 버튼 클래스)를 먼저 찾고, 옛 화면 클래스도 함께 지원합니다.
   12/16 밤 A/B/C 테마·GameRunner 교체로 클래스 이름이 바뀌었을 때 로봇이 옛 초록불을 잃지 않도록
   **실제 화면 구조를 먼저 확인하고** 셀렉터를 맞춥니다(사이트가 진짜로 안 눌리면 사이트를 고칩니다).

```bash
node robot/qa-questions-robot.mjs          # 4개 사이트 전 문항 (약 5~15초)
node robot/modes-robot.mjs                 # 방 3모드 + 일반게임 3종 동시 실행 (약 60초)
node robot/modes-robot.mjs bl-2v2 mc-game  # 일부만 돌 수 있음(기존 full-qa.json 에 합침)
node robot/merge-play-robot.mjs <폴더>      # 사이트별 play-robot 결과를 play-robot.json 으로 합침
```

- `full-qa.json` — `{ checked_at, state, questions:{sites[], total_questions, problems}, modes:{items[]} }`.
  한 사이트·모드라도 실패면 관제탑이 🔴 로 바뀝니다.
- 테스트 방 말고는 DB를 건드리지 않습니다. 12/19 본 대회 문서(`6b1656b5a577e5fc7dee2f4e`)는 읽지도 쓰지도 않습니다.


## 🔍 4대 사이트 문항 품질 검수 탭 (2026-12-17 추가)

관제탑 위쪽 **탭**에서 `🚦 시스템 현황` / `🔍 4대 사이트 문항 검수` 를 오갑니다.
문항 검수 탭은 `question-audit.json` 을 읽어 사이트별로 **총 문항 수 · 규칙 통과율 · 적발된 문항 카드**를 보여 줍니다.
카드에는 질문 원문 · 보기 4개(정답 표시) · 적발 사유 · 권장 수정안이 들어가고, 사이트별 필터가 있습니다.

```bash
node robot/audit-questions.mjs          # ① 규칙 검사 100% + ② AI 의미 검사 → question-audit.json
GROQ_FREE_API_KEY=$GROQ_FREE_API_KEY node robot/audit-questions.mjs   # AI까지 (Groq 무료 키, vault 명명 비밀)
AUDIT_AI=0 node robot/audit-questions.mjs        # 규칙만
AUDIT_AI_MAX=200 node robot/audit-questions.mjs  # AI 검사량 제한
```

- **규칙 검사(전 문항)** — 보기 중복 · 정답이 보기에 없음/여러 개 · 빈 보기 · 정답 미표기 ·
  반의어/유의어 동시 등장 · 같은 조사 명사 보기(밥을/빵을/물을) · 조사 불일치(을/를) ·
  같은 문제 다른 정답 등. `fail` 은 고쳐야 할 오류, `warn` 은 복수정답 의심입니다.
- **AI 의미 검사** — 빈칸·대화·문법 유형은 전부, 나머지는 10% 표본 + 규칙 적발 문항을
  무료 Groq(`openai/gpt-oss-120b`)에게 "정답 말고도 자연스러운 보기"로 물어 판정합니다.
  철자 변형(돼요/되요)과 조사 짝(을/를)은 규칙이 정하므로 AI가 '둘 다 된다'고 해도 제외합니다.
  AI 판정은 참고용이고, 한도(분당 토큰)에 걸리면 그 실행에서 남은 문항은 다음 실행이 이어서 검사합니다(`tmp/audit-ai-cache.json` 캐시).
- 결과 파일 `question-audit.json` — `{ checked_at, totals, ai, sites:[{ id, label, total, flagged, rule_fail, rule_warn, ai_checked, ai_pending, pass_rate, items[] }] }`.
- 이 검수는 **읽기만** 합니다. 다른 사이트 저장소는 얕게 받아 읽기만 하고 수정·배포하지 않습니다.

## 📲 앱 설치(다운로드) 현황 (2026-12-17 추가)

메인 현황 화면 위쪽(빨간 알림 바로 아래)에 **5개 사이트 합계 + 사이트별 + 기기별(안드로이드·아이폰·PC)** 숫자를 큰 글씨로 보여 준다.
(2026-12-20 `bmn-monitor-v6` 부터 **🎮 PLAY ON 3D** 가 5번째 칸으로 들어간다. 문서 `app_stats/playon3d`, 별칭 `playon-3d`.)
문구: "2026-12-17 적용 이후 설치·실행 기기 수 (1기기 1회)".

| 무엇 | 어디 | 방식 |
| --- | --- | --- |
| 세는 코드 | 4개 저장소 `src/lib/appInstallCounter.js` (같은 파일) | 앱 부팅 때 1번 + `appinstalled` 이벤트 |
| 세는 기준 | 홈 화면 앱으로 열림(`display-mode: standalone` · iOS `navigator.standalone`) 또는 설치 직후(`appinstalled`) | 앱 부팅 때 1번 |
| 기기 문서 | Firestore `playon-academy` → `app_installs/{site}_{device_id}` | `exists:false` 로만 생성 → 같은 기기면 409 |
| 사이트 합계 | 같은 프로젝트 → `app_stats/{site}` (`count`·`android`·`ios`·`desktop`·`updated_at`) | 기기 문서 생성과 **한 커밋**에서 +1 (생성이 409면 합계도 안 오름) |
| 관제탑 읽기 | `app_stats` 문서 5개만 | 설치 기기가 수천 대가 돼도 읽기 5건 |

- 1기기 1회는 서버에서 보장된다: 문서 ID 가 `{site}_{device_id}` 이고 '없을 때만 만들기'라서, 브라우저 저장소를 지우고 다시 시도해도 두 번 세지 않는다.
- 일반 브라우저 방문(설치 아님)과 `localhost` 에서는 아무 것도 보내지 않는다.
- 검증 스크립트: `/workspace/work/shared/verify-installs.mjs`(실브라우저 4개 사이트) · `verify-installs-unit.mjs`(standalone 경로) · `cleanup-installs.mjs`(검증 데이터 삭제).
- Firestore 규칙은 기존 그대로다(읽기 공개, 쓰기는 로그인 세션 — 방문자에게 보이지 않는 익명 세션 사용). 덕분에 `app_installs` 원본(device_id·UA)도 공개 읽기다. 규칙을 배포할 수 있게 되면 `app_installs` 읽기는 막고 `app_stats` 만 공개하는 게 좋다.

### 🎮 PLAY ON 3D — 실시간 점검 5번째 사이트 카드 (2026-12-20 `bmn-monitor-v6`)

실시간 점검 사이트 카드 목록에 **🎮 PLAY ON 3D** (`https://henry88587113-tech.github.io/playon-3d/`)가 5번째 사이트로 들어갑니다(플레이온 카드 바로 다음).
헤더 부제도 `배틀링고 · 영고 · 말문클릭 · 플레이온 · PLAY ON 3D` 로 바뀝니다.

| 항목 | 방식 |
| --- | --- |
| 메인 화면 (`p3-home`) | `page` — `index.html` HTTP 200 + `PLAY ON 3D` 마커 + 첫 앱 JS 파일 응답 확인 |
| 대회 (`p3-tournaments`, `#/tournaments`) · 관리자 (`p3-admin`, `#/admin`) | `hash` — 해시는 서버로 안 가므로 앱 셸 HTTP 200 + 마커만 확인하고 정직하게 `연결됨` 으로 표시(ms 그대로) |

앱 설치 숫자는 `app_stats/playon3d` 문서(Firestore `playon-academy`)를 읽습니다. 문서가 없으면 0으로 보이고, 문서가 생기면 자동으로 합산됩니다(별칭 `playon-3d` 도 인식).

## 🌐 3D 월드 (5곳) — 앱 설치 숫자만 (2026-12-20 추가 · 같은 날 심플화)

메인 화면 📲 앱 설치 현황 바로 아래에 **🌐 3D 월드 (5곳)** 카드가 있습니다.
2026-12-20 성헌님 지시("관제탑에 월드 다운로드 숫자만, 대여방·문항 상세는 월드 사이트 관리자에서")에 따라 카드에는 **월드별 이름 + 앱 설치(다운로드) 숫자만** 보여 줍니다. 각 타일은 해당 3D 월드로 새 탭 이동(`📲 앱 설치`)하고, 상세는 **`대여방·문항 상세는 PLAY ON 3D 관리자에서 →`**(<https://henry88587113-tech.github.io/playon-3d/#/admin>) 링크로 넘깁니다. 긴 설명·문항 breakdown·HTTP/ms·긴 회색 미연결 박스는 없앴습니다.

| # | 3D 월드 | 라이브 주소 | 저장소 |
| --- | --- | --- | --- |
| 1 | 🎮 PLAY ON 3D 통합 허브 | <https://henry88587113-tech.github.io/playon-3d/> | `henry88587113-tech/playon-3d` |
| 2 | ☕ 말문클릭 3D 한국어 타운 | <https://henry88587113-tech.github.io/malmun-3d-town/> | `henry88587113-tech/malmun-3d-town` |
| 3 | 🏫 영고학원 3D 영어 방탈출 | <https://henry88587113-tech.github.io/younggo-3d-escape/> | `henry88587113-tech/younggo-3d-escape` |
| 4 | 🏫 한겨레중학교 3D 반탈출 | <https://henry88587113-tech.github.io/hangyeore-3d-school/> | `henry88587113-tech/hangyeore-3d-school` |
| 5 | 🏛️ 의왕시청소년수련관 3D 체험관 | <https://henry88587113-tech.github.io/uyf-3d-center/> | `henry88587113-tech/uyf-3d-center` |

- **자동 점검 스크립트** `robot/qa-3d-worlds.mjs` — 5곳 라이브 URL HTTP 200·응답 ms, `manifest.webmanifest`(필수 항목·192/512 아이콘) + `sw.js`(200·fetch 처리) PWA 설치 가능 여부, 공개 저장소의 문제은행 소스(얇은 sparse clone → `js/data`)를 읽어 **전 문항**의 빈 보기/빈 정답·중복(id·문제·보기)·단일 정답 여부·보기 개수·해설을 검사합니다.
- 결과 파일은 **`worlds-3d.json`** (기존 `play-robot.json`·`full-qa.json` 은 건드리지 않음).
- **앱 설치(다운로드) 수** — 5곳 모두 서버 없는 0원 정적 구조라 실제 설치 카운터가 아직 없습니다. 거짓 숫자를 넣지 않기 위해 `worlds[].installs` 는 `null` 이고, 카드에는 `0` 대신 **`—` + `집계 연결 전`**, 하단에 `설치 카운터: 연결 대기` 라고 짧게 표시합니다. 나중에 Firebase/카운터를 붙여 `installs` 에 숫자(또는 `{ count }`)를 넣으면 타일에 바로 숫자로 뜹니다.

```bash
node robot/qa-3d-worlds.mjs        # 5곳 라이브 + PWA + 전 문항 검사 → worlds-3d.json (약 10초)
```

매일 06:00 예약 작업(`🤖-4대-사이트-실전-플레이-로봇-새벽-점검/run-robot.sh`)에 넣으려면 4) 커밋 단계 앞에 두 줄만 추가하면 됩니다:

```bash
WORLDS_3D_OUT="$TMP/worlds-3d.json" "$NODE" robot/qa-3d-worlds.mjs > "$TMP/.qa-3d.log" 2>&1 || true
git add worlds-3d.json
```

## 📊 「한영 입트임」(drive_tikitaka) 방문·설치 카운터 추가 (2026-12-22 · `bmn-monitor-v11`)

운전 티키타카 앱이 이름을 **「한영 입트임」**(`drive-tikitaka` 저장소)으로 바꾸면서, 관제탑의 **📲 앱 설치(다운로드) 현황**·**📊 방문자 · 가입자 현황** 카드에 6번째 사이트로 넣었습니다. 사이트 키(`id`)는 `drive_tikitaka` 그대로입니다.

| 무엇 | 어디 | 방식 |
| --- | --- | --- |
| 방문 | Firestore `playon-academy` → `site_visits/drive_tikitaka` (`today`·`todayDate`·`total`) | 같은 기기 하루 1회 · 문서가 아직 없으면 0명 |
| 설치 | 같은 프로젝트 → `app_stats/drive_tikitaka` (`count`·`android`·`ios`·`desktop`) | `app_installs/{site}_{device_id}` 와 한 커밋에서 +1 |
| 가입자 | 없음(비로그인 핸즈프리 PWA) | `—` · 비로그인 체험 |
| 실시간 활동 | `live_activity` (이벤트 `visit`·`start_click`·`install_click`·`share_click`·`leave`) | v16(2026-12-26)부터 실시간 활동 표 **6번째 줄**에 입장(visit)·시작(start_click)·전환(install_click)으로 표시 · 완주 칸은 `—`(공유 클릭 share_click 은 표 아래 한 줄) · 최근 활동 피드에도 그대로 |
| 설치 클릭 | 같은 `live_activity` 에서 `site=drive_tikitaka` · `event=install_click` 문서 수 (누적) | **앱 설치(다운로드) 현황** 6개 타일 모두 설치 완료 숫자 아래 `클릭 N회` 보조 표시 (v16) |

- 설치는 「앱 설치 현황」 6개 사이트 합계에 포함됩니다. 기존 5대 사이트의 실시간 점검 카드·신호등 집계는 그대로입니다.
- 모바일 설치는 6개 타일 **3+3** 배치, 데스크톱은 6칸 한 줄입니다.

## 🌍 나라별 방문자 카드 (2026-12-30 · `bmn-monitor-v18`)

👥 실제 사람 실시간 활동 카드 바로 아래에 **🌍 나라별 방문자** 카드를 넣었습니다.

- **원천**: Firestore `playon-academy` → `live_activity` 의 `tz`(브라우저 시간대)·`src`/`from`(유입 꼬리표)·`site`·`is_internal`·`qa`·`device`·`ts` 필드만 **읽기** (쓰기 0 · IP 저장 0 · ₩0).
- **집계 규칙** (21:00 리포트와 같음): 세션 = `site|sid` 묶음, 정렬은 `ts` 오름차순. 첫 이벤트 기준으로
  - 내부 `is_internal:true`(운영진·테스트·QA·로봇) 제외
  - QA(`qa=1` 또는 `from`/`src` 가 `qa_` 로 시작) 제외
  - 아침 점검 PC(첫 이벤트가 `desktop` 이고 KST 06:50~07:45) 제외
  - `leave`(나감) 비콘만 있는 세션 제외
- **나라 추정**: `tz` → 나라 표(`GEO_TZ`). `America/*` 는 미국. `tz` 가 없는 세션은 **`미상(배포 전)`** 으로 따로 표시(tz 기록 전 방문 — 2026-12-30 배포 전).
- **화면**: `오늘` / `최근 7일` 큰 토글 2개 · 국기 + 이름 + 가로 막대 + 세션 수(내림차순, 상위 8개 나라 + `기타 N개 나라`, `미상(배포 전)` 따로) · 아래 한 줄 `🧭 유입 꼬리표 TOP`(상위 5개) · `※ IP 미저장 · 브라우저 시간대(tz) 기반 추정 · 내부/QA/아침 점검 PC 제외`.
- **읽는 방식**: `day == 오늘`(오늘) 또는 `day >= 6일 전`(최근 7일) 조건에 `select`(필드 선택)로 가벼운 `runQuery` 1번. 오늘은 처음 열 때 + 90초마다, 최근 7일은 토글을 누를 때만 읽고 보고 있는 동안 5분마다 갱신합니다. 날짜 경계는 `day`(KST 날짜) 기준.
- 단위 검증: 같은 문서 묶음을 Python(`final_numbers.py`)과 JS 로 각각 집계해 나라별·유입 꼬리표 숫자가 일치함을 확인했습니다(내부/QA/아침 PC/leave 필터 포함).

## ⭐ 실제 리뷰 탭 · 👥 실시간 활동 탭 · 📊 최근 5일 방문자 그래프 (2027-01-01 · `bmn-monitor-v19`)

### 탭 구성 (4개)
`🚦 시스템 현황` · `👥 실시간 활동` · `🔍 문항 검수` · `⭐ 실제 리뷰` — 좁은 폰(≤480px)에서는 탭 이름을 짧게(`🚦 현황` · `👥 실시간` · `🔍 검수` · `⭐ 실제 리뷰`) 보여 줍니다.
딥링크: `#live` · `#audit` · `#reviews`. PWA 바로가기(manifest shortcuts)에도 `👥 실시간 활동 보기`·`⭐ 실제 리뷰 보기`를 추가했습니다.

### 👥 실시간 활동 탭 (시스템 현황에서 승격)
성헌님 피드백("실시간 피드가 안 보인다")으로 두 가지를 고쳤습니다.

1. **최근 활동 피드가 비어 보이던 문제 수정** — 피드는 `live_activity` 최신 문서를 `ts` 내림차순으로 읽은 뒤 `is_internal:true`(운영진·테스트·QA·로봇)·`qa`/`qa_` 유입을 걸러 최신 15건만 보여 줍니다.
   - 기존에는 30건만 읽어서, 최신 30건이 전부 내부 활동이던 시각(2027-01-01 03:xx KST에는 최신 53건이 내부 활동)에는 피드가 통째로 0건이 되어 *"아직 실제 사람 활동이 0건이에요"* 로 보였습니다.
   - 이제 30건 → 90 → 270 → 300건까지 실제 활동 15건이 나올 때까지 더 읽습니다(평소에는 30건만 읽어 가볍습니다).
   - 피드 아래에 `🧹 최근 활동 N건 중 운영진·테스트·QA M건은 숨기고 실제 활동 15건을 보여 줍니다` 한 줄로 숨긴 양을 투명하게 표시합니다.
2. **카드를 상단 탭 `👥 실시간`으로 승격** — 첫 화면 상단 탭 바에서 한 번에 누르면 바로 보입니다(기존에는 알림·사용자 막힘 카드 아래에 묻혀 스크롤이 필요했습니다).

### 📊 최근 5일 일별(요일별) 실제 방문자 막대 그래프
`👥 실시간 활동` 탭 안(오늘 KPI 타일 바로 아래)에 `12/28(월)`~`오늘` 5일 막대 그래프를 넣었습니다.

- **원천**: `playon-academy` → `live_activity` (필드 선택 `select` runQuery, 읽기 전용 · 쓰기 0 · ₩0 · 외부 라이브러리 없음 — CSS 막대 높이 %).
- **집계 규칙**: `사이트|세션ID`를 **하루 1세션**으로 묶고(문서의 `day` = KST 날짜), 첫 이벤트 기준으로
  - 운영진·테스트 `is_internal:true` 제외 · QA(`qa=1` 또는 `from`/`src` 가 `qa_`) 제외
  - 아침 점검 PC: 첫 이벤트가 `desktop` 이고 KST **06:50~07:50** 제외
  - `leave`(나감) 비콘만 있는 세션 제외
- **화면**: 막대 위에 세션 수 큰 숫자, 아래에 `12/28` + 요일, 오늘 칸은 파란색 + `금 · 오늘`. 헤더에 `5일 합계 N세션`.
- **읽기 절약(캐시)**: 오늘 칸은 열 때마다 새로 읽고, 지난 4일은 끝난 날의 숫자라 브라우저 `localStorage`(`bmn-live-daily-v1`)에 한 번 저장해 다시 읽지 않습니다. 새 날이 되면 어제 하루치만 한 번 더 읽습니다. ↻ 지금 새로고침을 누르면 5일 전체를 다시 읽습니다.
- **검증(2027-01-01 03:27 KST 실측)**: 12/28 **51** · 12/29 **32** · 12/30 **63** · 12/31 **102** · 1/1 **26** (합계 274세션). 같은 문서 묶음을 Python 으로 따로 집계한 값과 일치합니다.

### ⭐ 실제 리뷰 탭
코리언클릭·읽기클릭 학생 후기를 한 탭에서 봅니다(공개 읽기 전용 · 쓰기 0 · ₩0).

- **원천(둘 다 공개 읽기)**:
  - 코리언클릭 — `korean-click-flow` → `kc2027_session_reviews` (`satisfaction`·`review_text`·`display_name`·`email`·`class_id`·`day`/`day_key`·`steps_done`·`homeworkGameTag`)
  - 읽기클릭 — `playon-academy` → `readclick_reviews` (`rating`·`text`·`nick`·`author`·`lang`·`day`)
  - `korean-click-flow` 공개 웹 키는 관제탑의 `FB.malmun` 으로 이미 쓰던 값 그대로입니다. `https://henry88587113-tech.github.io/bmn-monitor/` 에서 읽기 200 · CORS 허용 확인, 키의 HTTP Referer 제한 없음(로컬 `localhost` 테스트도 200).
- **상단 요약**: `총 실제 리뷰 수` · `평균 별점` · `코리언클릭/읽기클릭 카운트` 타일 4개 + **최신 1건** 카드.
- **필터 칩**: `전체` / `🇰🇷 코리언클릭` / `📖 읽기클릭` / `★2 이하 주의`(있으면 빨간 강조).
- **카드**: 별점(★ + 점수) · 이름 + 이메일 축약(`geo…@gmail.com`) · 날짜(KST) · 사이트 배지 · 후기 원문 그대로 · 수업 정보(반·`N일차 · 날짜`·`N/5단계 완료`·게임 태그).
- **QA·테스트 자동 제외(기본) + 투명 토글** — 아래 규칙에 걸린 후기는 목록에서 빠지고 `🧪 테스트 제외됨 N건 보기` 버튼으로 전부(제외 이유 포함) 확인할 수 있습니다.
  1. 이메일에 `kcfqa` (예: `henry88587113+kcfqa1217@gmail.com`)
  2. 이메일 로컬/도메인이 `qa` 테스트 주소 (`+qa`·`qa@`·`qa.` 등)
  3. 문서에 `qa=true`
  4. `QA 테스트`·`QA test` 로 시작하는 글
  5. 2026-12-28 읽기클릭 테스트 점검 문구 `읽기연습 끝판왕이네요`
- **검증(2027-01-01 03:10 KST 실측)**: 전체 18건 중 QA 2건 제외 → **실제 16건**(코리언클릭 10 · 읽기클릭 6) · 평균 ★ **4.6** · ★2 이하 1건 · 최신 1건 George Ssekandi `Mostly redoing`(2026-12-31 19:44 KST · ★4).
- **갱신**: 처음 열 때 미리 읽고, 탭을 보고 60초가 지났거나 `↻ 지금 새로고침`을 누르면 다시 읽습니다(90초 주기 확인 중 리뷰 탭을 보고 있을 때).

## 📱 실제 리뷰 탭 모바일 가로 잘림 수정 (2027-01-01 · `bmn-monitor-v20`)

성헌님 폰 캡처(`2027-01-01 08:47 KST`)에서 ⭐ 실제 리뷰 카드의 배지(`🇰🇷 코리언클릭`)와 날짜(`2026-12-31 17:12 KST`)가 오른쪽 밖으로 잘리고 헤더 `앱 설치` 버튼도 잘려 보였습니다.

- **원인**: 폰에서 화면이 확대(핀치줌 또는 Chrome 페이지 확대 약 112~115%)된 상태라 layout 폭(390/430px)보다 보이는 폭(`visualViewport.width` 약 348/384px)이 좁았고, 페이지가 layout 폭 기준으로 그려져 오른쪽 20~30px이 화면 밖으로 나갔습니다. (표준 배율 100%의 360×800·390×844에서는 가로 넘침 0px였다는 것을 Playwright로 확인)
- **수정 1 — 카드 줄바꿈 강화**: 리뷰 카드 헤더(`.rev-top`)·이름/이메일·시각 줄(`.rev-who`)·태그 줄(`.rev-meta .rm`)에 `flex-wrap:wrap`, `min-width:0`, `max-width:100%`, `overflow-wrap:anywhere`, `word-break:break-word` 적용. 배지(`.rev-badge`)는 `flex:0 1 auto`, `white-space:normal`로 좁으면 줄바꿈, 태그 칩도 `white-space:normal`로 잘리지 않고 접힘. 필터 칩·`테스트 제외됨` 버튼·안내문·하단 상태 문구에도 같은 규칙.
- **수정 2 — 좁은 폰 컴팩트 크기**: `≤400px`(별점 17px·배지 10px·카드 여백 12px 등) · `≤340px`(KPI 2열·별점 16px·헤더 `앱 설치` 축소).
- **수정 3 — 화면 확대 대응**: `visualViewport.width`가 `innerWidth`보다 좁으면(확대 상태) `html.vv-zoom`을 켜고 `--vvw`에 보이는 폭을 넣어 `.wrap`을 그 폭으로 줄여 그 안에서 줄바꿈합니다(헤더 부제·탭 짧은 이름·리뷰 카드 컴팩트 규칙 동시 적용). 배율 100%에서는 아무 동작도 하지 않습니다. `visualViewport` resize/scroll·`orientationchange`에서 다시 계산.
- **검증**: 360×800 · 390×844에서 전 탭 `scrollWidth <= innerWidth`(가로 넘침 0px) · 배지·날짜 잘림 0건 · 콘솔 오류 0건 · 페이지 확대 1.12×에서도 잘림 0건. 기존 4탭·실시간 피드·5일 막대 그래프·리뷰 16건 필터 로직 무손상. 캡처: `downloads/bmn-monitor-review-fix-20270101.png`.

## 🌍 나라별 방문자 — 모든 나라 펼쳐 보기 (2027-01-02 · `bmn-monitor-v22`)

성헌님 요청("모든나라 보이게 안되?")에 따라 `나라별 방문자` 카드가 상위 8개만 보여 주고 나머지를 `기타 N개 나라`로 합치던 것을 없앴습니다.

- **무엇이 바뀌었나**: `오늘`·`최근 7일` 두 탭 모두에서 방문자 1건 이상인 모든 나라를 건수 내림차순으로 전부 표시합니다(`기타 N개 나라` 행 없음).
- **미분류는 맨 아래로**: 시간대(tz)가 추정표에 없어 나라를 못 정한 항목(`🌐 UTC`, `🌐 Etc/Unknown` 등)과 `미상(배포 전)`은 나라 목록 아래에 기존 회색 스타일로 따로 둡니다. `· N개 나라` 숫자는 실제 나라만 셉니다.
- **모바일 정렬**: 390×844에서 국기·이름·막대·숫자 줄이 그대로 맞도록 나라 칸을 넓혔습니다(112→136px, ≤360px 96→126px). 9자 이름(`중앙아프리카공화국`)까지 잘리지 않습니다.
- **검증(2027-01-02 22:58 KST 라이브 실측, 390×844 · `bmn-monitor-v22`)**
  - 오늘 169세션 · 10개 나라: 한국 56 · 나이지리아 48 · 미국 37 · 말리 10 · 가나 5 · 싱가포르 2 · 인도 2 · 중국 2 · 사우디 1 · 스페인 1 + 미분류 UTC 2 + 미상(배포 전) 3
  - 최근 7일 552세션 · 14개 나라: 한국 141 · 나이지리아 134 · 미국 79 · 말리 22 · 우간다 11 · 가나 9 · 미얀마 9 · 인도네시아 4 · 싱가포르 3 · 인도 3 · 사우디 2 · 스페인 2 · 중국 2 · 케냐 1 + 미분류 UTC 3 · Etc/Unknown 1 + 미상(배포 전) 126
  - `기타` 0건 · 가로 넘침 0px(390·360·320) · 이름 잘림 0건 · 콘솔 오류 0건 · 나라 68줄 복제 스트레스에서도 넘침 0 · 4탭(실시간·검수·리뷰)·5일 그래프 정상
  - 캡처: `downloads/monitor-v22-all-countries/01-today-all-390.png`, `02-7days-all-390.png`

## 구성

| 파일 | 역할 |
| --- | --- |
| `index.html` | 관제탑 화면 (실시간 점검, 모의 고장 테스트, 📲 앱 설치 현황, 🌐 3D 월드 통합 관리 5곳) |
| `manifest.json` | PWA 설치 정보 (이름·아이콘·`start_url`·`scope`) |
| `sw.js` | 서비스워커 — 껍데기만 캐시, 점검 대상 요청과 `*.json` 상태는 가로채지 않음(v4) |
| `worlds-3d.json` | 3D 월드 5곳 라이브·PWA·문제은행 검사 결과 |
| `snapshot.json` | 마지막 자동 브라우저 점검 기록 |
| `play-robot.json` | 실전 플레이 로봇(4개 사이트 실플레이) 마지막 결과 |
| `full-qa.json` | 매일 전 문항 검수 + 1:1·2:2·3:3 실전 모드 + 일반 학습 게임 결과 |
| `question-audit.json` | 4대 사이트 문항 품질·복수정답 검수 결과 (🔍 문항 검수 탭) |
| `robot/audit-questions.mjs` | 문항 품질 검수 — 규칙 100% + AI 의미 검사 |
| `robot/dump-questions.mjs` | 4개 사이트 객관식 문항을 하나의 모양으로 뽑는 도구 |
| `robot/play-robot.mjs` | 실전 플레이 로봇 — 코스 선택 → 시작 → 첫 문 거리·제한시간 확인 → 이동 → 문제 풀이 → 오답 1.5초 잠금 → 새로고침 → 로그인 안쪽(마이페이지·이력·오답노트·플레이온 포털) |
| `robot/qa-questions-robot.mjs` | 4개 사이트 문제은행 전수 검수 로봇(브라우저 없음) |
| `robot/qa-3d-worlds.mjs` | 3D 월드 5곳 라이브 HTTP·PWA 설치 가능 여부·문제은행 전수 검사 로봇 → `worlds-3d.json` |
| `robot/modes-robot.mjs` | 배틀링고 방탈출 1:1·2:2·3:3 실전 방 + 일반 학습 게임 3종 실전 풀이 |
| `robot/merge-play-robot.mjs` | 사이트별로 병렬 실행한 play-robot 결과 합치기 |
| `icon-*.png`, `icon.svg` | 앱 아이콘 (192·512·maskable) |
