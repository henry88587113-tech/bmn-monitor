/* 배움누리 통합 관제탑 — 서비스워커
   목적
   · 폰 홈 화면에 앱처럼 설치(PWA)되기 위한 최소 요건을 채운다.
   · 껍데기(HTML·manifest·아이콘·스냅샷)만 캐시하고, HTML 은 "네트워크 먼저"라 새 배포가 바로 반영된다.
   · 점검 대상(다른 사이트 주소, Firebase, Gemini)은 절대 가로채지 않는다.
     관제탑은 항상 실시간 응답을 봐야 하므로 캐시가 끼면 안 된다.
   · 실시간 상태 JSON(play-robot.json · full-qa.json · snapshot.json 등 *.json)은
     캐시에 저장하지도, 캐시에서 내보내지도 않는다(v2).
     v1 은 이 파일들을 networkFirst 캐시에 담아 두었다가 느리거나 끊긴 순간에 옛 결과를 돌려줘서,
     이미 고쳐 배포한 사이트가 계속 빨간불로 보였다. 상태 JSON 은 언제나 서버의 현재 값이어야 한다.
   · 이 파일은 /monitor/ 아래에 있으므로 적용 범위(scope)도 /monitor/ 다.
     메인 플레이온 앱의 /sw.js, 영업센터 /sales/sw.js 와는 별개로 동작한다. */

/* v22 — 🌍 나라별 방문자 전부 펼쳐 보기(2027-01-02): 상위 8개 자르기·'기타 N개 나라' 합치기 제거, 방문자 1건 이상인 모든 나라를 건수 내림차순으로 전부 표시(오늘·최근 7일 두 탭) · 시간대 미분류(UTC 등)·미상(배포 전)은 맨 아래 따로(회색 스타일) · 나라 칸 넓혀 긴 이름도 안 잘리게(112→136px, ≤360px 96→126px).
   v21 — 👥 실시간 활동 4대 사이트 is_internal·재방문 반영(2027-01-02): 영고·말문클릭·플레이온·PLAY ON 3D 도 live_activity 에 vid·returning·is_internal 을 남김(liveInternal) → 표 숫자는 is_internal:true(운영진·검수·봇)를 빼고 세고, 표 아래 줄에 5개 사이트 오늘 제외·재방문(D1+) 건수. 기존 피드·5일 그래프·나라별 카드 무손상.
   v20 — 📱 리뷰 카드 모바일 가로 잘림 수정(2027-01-01): ⭐ 실제 리뷰 카드 헤더·이메일/시각 줄·태그 줄 flex-wrap·min-width:0·overflow-wrap:anywhere(배지·날짜·태그 잘림 0) · 좁은 폰(≤400·≤340) 컴팩트 크기 · 화면 확대(핀치줌·크롬 페이지 확대) 시 visualViewport 폭에 맞춰 .wrap 줄바꿈(오른쪽 잘림 0) · 나머지 4탭·실시간 피드·5일 막대 그래프·리뷰 필터 무손상.
   v19 — ⭐ 실제 리뷰 탭 + 👥 실시간 활동 탭 승격 + 📊 최근 5일 방문자 그래프(2027-01-01): 상단 탭 4개(시스템 현황/실시간 활동/문항 검수/실제 리뷰 · 좁은 폰은 짧은 이름 · 딥링크 #live #audit #reviews) · 실시간 피드가 내부 활동에 묻혀 비던 문제 수정(30→90→270→300건까지 실제 활동 15건이 나올 때까지 읽음 · 숨긴 건수 표시) · 최근 5일 일별 실제 방문자 CSS 막대 그래프(live_activity 익명 세션 · is_internal·QA·아침 06:50~07:50 PC·나감만 제외 · 지난 4일은 localStorage 캐시) · 실제 리뷰(코리언클릭+읽기클릭 · QA 자동 제외 + '테스트 제외됨 N건 보기' 토글 · 읽기 전용 · ₩0).
   v18 — 🌍 나라별 방문자 카드(2026-12-30): live_activity 의 브라우저 시간대(tz)로 나라 추정(IP 저장 0) · 오늘/최근 7일 토글 · 국기+이름+막대+세션 수(내림차순 · 미상(배포 전) 따로) · 유입 꼬리표 TOP · 내부/QA/아침 점검 PC/leave 단독 비콘 제외.
   v17 — 👥 실제 사람 실시간 활동: 배틀링고 live_activity 의 is_internal(운영진·테스트·QA·로봇)을 빼고 실사용만 셈 + 오늘 제외 N건 · 재방문(D1+) N건(returning) + 피드에서 내부 활동 필터(2026-12-27).
   v16 — 👥 실시간 활동 표에 6번째 줄 🚗 한영 입트임(drive_tikitaka) 추가 + 📲 앱 설치 타일마다 누적 '설치 클릭 N회' 보조 표시(2026-12-26).
   v15 — 오류 필터 수리(2026-12-25): 교차 출처(opaque) 사이트(배틀링고)도 Last-Modified 를 CORS 로 읽어 배포 시각 자동 갱신 · 말문클릭 구 경로(/korean-click-flow/…) 오류는 구경로·구SW 로 접기 · 배포 기준표 최신화.
   v14 — 🚨 사용자 실시간 막힘(로그인·게임·저장 실패) 카드(2026-12-24): runtime_errors category:'user_block' 전용 요약 · 단순 사용자 취소/입력 오류는 노란 참고/접힘 · runtime_errors 60건 읽기.
   v13 — 🧭 유입 경로 꼬리표에 와디즈 베타(wadiz_beta)·교실·학원(classroom) 추가(2026-12-24).
   v12 — 🧭 유입 경로 (?from=) 카드(2026-12-22): QR·링크 꼬리표별 방문 세션·앱 설치 집계(live_activity·app_installs) + 최근 유입(site_visits.from) · 최근 활동 피드 🧭 from 칩.
   v11 — 📊 「한영 입트임」(drive_tikitaka) 방문·설치 카운터 추가(2026-12-22): 방문자·가입자 현황 6개 사이트 + 앱 설치 현황 6번째 칸(🚗) · 문서가 아직 없으면 0명/0설치 · 실시간 활동 표에는 넣지 않음(최근 활동 피드에만 노출).
   v10 — 👥 실제 사람 실시간 활동(2026-12-21): 비로그인 포함 익명 세션 추적(live_activity) · QA·로봇 자동 제외 · 사이트별 입장→시작→완주→전환 · 최근 15건 실시간 피드(15초).
   v9 — 🧹 해결된 오류 검수·정리(2026-12-20): 3D 월드 10곳 배포 시각 자동 판정 + 3D WebGL 2D 대체(봇·QA) 구분 + 기본 화면 '살아 있는 진짜 오류'만 + '해결됨·무해 경고 N건 보기' 접힘 토글.
   v8 — 📊 방문자·가입자 현황 안내 문구 정리(PLAY ON 3D 방문 집계 5/5 연결 완료 반영, 2026-12-20).
   v7 — 📊 5대 사이트 방문자 · 가입자 현황 카드 추가(앱 설치 현황 바로 아래 · 오늘·누적 방문 + 가입자 · 2026-12-20).
   v6 — 🎮 PLAY ON 3D 실시간 점검 5번째 사이트 카드 + 헤더 5개 사이트 + 📲 앱 설치(다운로드) 현황 PLAY ON 3D 5번째 칸(app_stats/playon3d · 5개 사이트 합계 · 모바일 3+2 그리드, 2026-12-20).
   v5 — 🌐 3D 월드(5곳) 카드 심플화(앱 설치 숫자만 · 모바일 260~390px 잘림 수정) + 네트워크 우선 유지(2026-12-20).
   v4 — 🌐 3D 월드 통합 관리(5곳) 카드 추가(2026-12-20) · worlds-3d.json 은 *.json 이라 캐시 금지 그대로.
   v3 — 앱 설치(다운로드) 현황 카드 추가(2026-12-17). 껍데기만 캐시하고 상태 JSON 은 늘 실서버.
   v2 — 상태 JSON 캐시 금지 + 오래된 껍데기 캐시 정리. 버전을 올리면 폰의 앱이 즉시 새 SW 로 교체된다. */
const VERSION = 'bmn-monitor-v22';
const CACHE = 'bmn-monitor-shell-' + VERSION;
const CACHE_PREFIX = 'bmn-monitor-shell-';
const NAV_TIMEOUT = 5000;

const SHELL = [
  './',
  './index.html',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
];
/* snapshot.json 은 일부러 넣지 않는다 — 점검 결과 JSON 은 캐시하지 않는다(아래 mustPassThrough). */

/* 인터넷이 완전히 끊겼을 때 보여 줄 최소 화면 (캐시가 지워져도 살아남는다) */
const OFFLINE_HTML =
  '<!DOCTYPE html><html lang="ko"><meta charset="utf-8">' +
  '<meta name="viewport" content="width=device-width,initial-scale=1">' +
  '<title>관제탑 · 오프라인</title>' +
  '<body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;' +
  'font-family:-apple-system,\'Apple SD Gothic Neo\',sans-serif;background:#0b1220;color:#fff;text-align:center;padding:24px">' +
  '<div><div style="font-size:52px">📡</div><h1 style="font-size:19px;margin:12px 0 6px">인터넷 연결이 끊겼어요</h1>' +
  '<p style="font-size:13px;color:#9fb6d4;line-height:1.6;margin:0">연결이 돌아오면 <b>새로고침</b> 한 번으로 다시 점검합니다.</p>' +
  '<button onclick="location.reload()" style="margin-top:18px;padding:13px 22px;border:0;border-radius:12px;' +
  'background:#12b981;color:#04231a;font-weight:900;font-size:14px">다시 시도</button></div></body></html>';

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      await Promise.all(
        SHELL.map(async (url) => {
          try {
            const res = await fetch(new Request(url, { cache: 'reload' }));
            if (res && res.ok) await cache.put(url, res.clone());
          } catch (e) {
            /* 하나 실패해도 설치는 계속 */
          }
        }),
      );
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      // 우리 관제탑 캐시만 정리한다. (플레이온·영업센터 캐시는 건드리지 않는다)
      await Promise.all(
        keys.filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE).map((k) => caches.delete(k)),
      );
      await self.clients.claim();
    })(),
  );
});

/* 점검 요청(다른 사이트·Google API)과 실시간 상태 JSON 은 서비스워커가 관여하지 않는다 */
function mustPassThrough(req, url) {
  if (req.method !== 'GET') return true;
  if (url.origin !== self.location.origin) return true;
  if (url.pathname.includes('/__/')) return true;
  if (req.headers.has('range')) return true;
  /* 실시간 점검 결과(play-robot.json · full-qa.json · snapshot.json …)는 캐시 금지.
     캐시가 끼면 이미 고친 사이트가 옛 빨간불로 계속 보인다. */
  if (/\.json$/i.test(url.pathname)) return true;
  return false;
}

function freshRequest(req) {
  try {
    if (req.mode === 'navigate') {
      return new Request(req.url, { cache: 'no-cache', credentials: 'include', redirect: 'follow' });
    }
    return new Request(req, { cache: 'no-cache' });
  } catch (e) {
    return req;
  }
}

async function networkFirst(req, timeout) {
  const cache = await caches.open(CACHE);
  const network = fetch(freshRequest(req)).then((res) => {
    if (res && res.ok && res.type === 'basic') {
      cache.put(req, res.clone()).catch(() => {});
    }
    return res;
  });
  if (!timeout) {
    try {
      return await network;
    } catch (e) {
      const hit = await cache.match(req, { ignoreSearch: true });
      if (hit) return hit;
      throw e;
    }
  }
  let timer;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('sw-timeout')), timeout);
  });
  try {
    return await Promise.race([network, timeoutPromise]);
  } catch (e) {
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    return network;
  } finally {
    clearTimeout(timer);
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  let url;
  try {
    url = new URL(req.url);
  } catch (e) {
    return;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
  if (mustPassThrough(req, url)) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          return await networkFirst(req, NAV_TIMEOUT);
        } catch (e) {
          const cache = await caches.open(CACHE);
          return (
            (await cache.match(req, { ignoreSearch: true })) ||
            (await cache.match('./index.html')) ||
            new Response(OFFLINE_HTML, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })
          );
        }
      })(),
    );
    return;
  }

  event.respondWith(
    networkFirst(req).catch(async () => {
      const cache = await caches.open(CACHE);
      return (await cache.match(req, { ignoreSearch: true })) || Response.error();
    }),
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'skip-waiting') self.skipWaiting();
});
