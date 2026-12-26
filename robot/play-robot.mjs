/**
 * play-robot.mjs — 4대 사이트 실전 플레이 자동 점검 로봇 (관제탑 bmn-monitor 연동)
 *
 *   node robot/play-robot.mjs                # 4개 사이트 모두
 *   node robot/play-robot.mjs younggo malmun # 일부만
 *   PLAY_ROBOT_SITE=playon node robot/play-robot.mjs
 *
 * 결과는 play-robot.json 으로 저장되고, 관제탑(bmn-monitor)이 그 파일을 읽어
 * 한 건이라도 FAIL 이면 상단에 🔴 빨간불을 띄운다.
 *
 * 무엇을 실제로 하는가 (사람이 하던 플레이를 그대로)
 *   1) 방 만들기 — 코스를 고르고 시작 버튼을 누른다
 *      (첫 화면이 25초 안에 안 뜨면 한 번 더 열어 본다 — 일시적인 CDN·빈 화면으로
 *       관제탑이 빨개지지 않게. 두 번 다 안 뜨면 문서 HTTP 코드·#root 상태·번들 실패를 함께 남긴다)
 *   2) 시작 확인 — HUD 가 0/문개수 로 뜨고 미로가 그려진다
 *      · 첫 문이 출발 칸 바로 옆(실제 통로 1칸)에 붙어 있지 않은지 — 미로 벽을 따라 BFS 로 실제 칸수를 센다
 *      · 문제 제한시간이 45초 이상인지(영고·말문클릭·플레이온) / 연습 모드는 무제한인지(배틀링고)
 *   3) 이동 — 실제 키(←↑→↓)로 걷는다. 걷는 동안 미로가 다시 만들어지지 않는지(0깜박임) 서명 비교
 *   4) 문제 풀이 — 잠긴 문에 닿아 열린 문제를 정답으로 풀고, 문이 실제로 열리는지(HUD 증가) 확인
 *   5) 오답 1회 — 첫 문에서 일부러 틀려(오답 피드백 표시·문 안 열림 확인)
 *      **오답 피드백 뒤 1.5초 안에 잠금이 풀리고 다시 풀 수 있는지** 확인한다.
 *      (5초 이상 갇히면 🔴 FAIL — 2026-12-18 사이트 수정: 5초 → 1.5초)
 *   6) 새로고침 — 페이지를 새로 열어 앱이 정상 기동하고 새 판이 0/N 로 시작하는지 확인
 *   7) 로그인 안쪽 — 각 사이트 QA/데모 계정으로 로그인해 마이페이지·학습/게임 이력·
 *      오답노트(망각곡선)·플레이온 학원 포털을 1회씩 방문하고 콘솔 에러 0건·주요 카드 렌더링을 확인
 *
 * 네 사이트 모두 같은 방탈출 항목으로 점검한다. 배틀링고는 로그인 없이 열리는
 * 연습 모드(`/battlelingo-app/escape/practice?e2e=1`)로 방탈출을 실제로 플레이하고,
 * 이어서 공개 화면(홈·battlelingo.com·/1219)과 🐛 버그 신고 버튼까지 확인한다.
 * 로그인 안쪽 점검은 battlelingo-app(GitHub Pages)의 QA 계정만 쓴다 —
 * 12/19 본 대회(battlelingo.com, 6b1656b5a577e5fc7dee2f4e)는 읽지도 쓰지도 않는다.)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = process.env.PLAY_ROBOT_OUT || path.join(HERE, '..', 'play-robot.json');
const PW_MODULE = process.env.PW_MODULE || '/workspace/tools/node_modules/playwright/index.mjs';
const EXEC = process.env.PW_CHROME
  || '/workspace/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell';

const pw = await import(PW_MODULE);
const { chromium } = pw.default || pw;

const KEY = { n: 'ArrowUp', s: 'ArrowDown', e: 'ArrowRight', w: 'ArrowLeft' };

const SITES = {
  younggo: {
    label: '영고 방탈출',
    url: 'https://henry88587113-tech.github.io/speak-young-go/#/escape',
    hook: 'younggoEscape',
    courseTestId: 'escape-course-초등',
    startTestId: 'escape-start',
    courseLabel: '초등',
    requirePage: 'escape-page',
    insideCheck: checkInsideYounggo,
  },
  malmun: {
    label: '말문클릭 방탈출',
    url: 'https://henry88587113-tech.github.io/korean-click-flow/#/escape',
    hook: 'malmunEscape',
    courseTestId: 'escape-course-입문',
    startTestId: 'escape-solo-start',
    courseLabel: '입문',
    requirePage: 'escape-setup',
    insideCheck: checkInsideMalmun,
  },
  playon: {
    label: '플레이온 방탈출',
    url: 'https://henry88587113-tech.github.io/younggo-academy/#/escape',
    hook: 'playonEscape',
    courseTestId: 'escape-course-초등',
    startTestId: 'escape-solo-start',
    courseLabel: '초등',
    requirePage: 'escape-setup',
    // 2026-12-26: 방탈출 설정 화면에 처음 1번 뜨는 인터랙티브 튜토리얼 오버레이 — [건너뛰기]를 직접 눌러 닫는다
    tutorialCase: '튜토리얼 닫기(건너뛰기)',
    insideCheck: checkInsidePlayon,
  },
  battlelingo: {
    label: '배틀링고 방탈출',
    // 로그인 없이 열리는 연습 모드. ?e2e=1 이면 검수용 창구(window.battlelingoEscape)가 열린다.
    url: 'https://henry88587113-tech.github.io/battlelingo-app/escape/practice?e2e=1',
    hook: 'battlelingoEscape',
    courseTestId: 'escape-course-standard',
    startTestId: 'escape-solo-start',
    courseLabel: '표준 25문',
    requirePage: 'escape-setup',
    // 연습 모드도 대회와 같은 3·2·1 동시 출발(3.2초) 뒤에 걷기 시작한다.
    preWaitMs: 4200,
    // 미로가 25x17 로 커서(영고 9x9) 문까지 걷는 칸이 많다 — 넉넉히 준다.
    maxSteps: 150,
    // Firebase 를 끊으면 배틀링고 앱이 화면을 못 그린다(로그인 상태 확인이 먼저다).
    // 연습 모드는 DB 읽기·쓰기가 없으므로 그대로 두고 연다.
    allowFirebase: true,
    // 배틀링고 방탈출은 오답 뒤 피드백 창을 닫지 않고 같은 창에서 1.5초 잠금(보기 disabled)이 풀린다
    wrongKeepsModalOpen: true,
    // 2026-12-21: 배틀링고 앱은 문제 창이 열린 직후 260ms 안에 들어온 제출을 무시한다
    //  (문을 여는 탭이 보기를 눌러 '오답'이 되던 12-17 재검수 #37726 보호 장치 — 앱의 의도된 동작).
    //  사람이 문제를 읽고 답을 고르는 시간만큼 기다렸다가 누른다. 로봇이 곧바로(실측 약 266ms) 누르면
    //  260ms 경계에 걸려 오답 클릭이 조용히 무시된다(12-21 06:05 실행에서 오답 3항목이 연달아 실패한 원인).
    answerDelayMs: 450,
    // 연습 모드는 문제 제한시간이 없다(무제한)
    unlimitedQuizTime: true,
    insideCheck: checkInsideBattlelingo,
    publicChecks: {
      url: 'https://henry88587113-tech.github.io/battlelingo-app/',
      extra: ['https://battlelingo.com/', 'https://battlelingo.com/1219'],
    },
  },
};

function sig(level) {
  if (!level) return '';
  const cells = level.cells || [];
  const walls = cells.map((c) => `${c.n ? 1 : 0}${c.e ? 1 : 0}${c.s ? 1 : 0}${c.w ? 1 : 0}`).join('');
  const doors = (level.doors || []).map((d) => `${d.x},${d.y}`).join(';');
  return `${level.cols}x${level.rows}|${walls.slice(0, 4000)}|${doors}`;
}

/** 문제 창이 '보이는지' (DOM 에 남아 있어도 숨겨진 경우가 있다) */
async function quizVisible(page) {
  return page.locator('[data-testid="escape-quiz"]').first().isVisible().catch(() => false);
}

/** 요소가 없으면 기다리지 않고 빈 문자열 — page.textContent 는 요소를 15초까지 기다리므로 안 된다 */
async function textIfAny(page, selector) {
  return (await page.evaluate((sel) => document.querySelector(sel)?.textContent || '', selector).catch(() => '')).replace(/\s+/g, ' ').trim();
}

/** 문제 창이 닫힐 때까지 짧게 기다린다 */
async function waitQuizClosed(page, maxMs = 4000) {
  const t0 = Date.now();
  while (Date.now() - t0 < maxMs) {
    if (!(await quizVisible(page))) return true;
    await page.waitForTimeout(200);
  }
  return !(await quizVisible(page));
}

/**
 * 2026-12-26 🎮 새 인터랙티브 튜토리얼 오버레이 대응 (플레이온 공통 — GameTutorialOverlay).
 *
 * 12-26 새벽 배포로 처음 방문한 화면에 어두운 백드롭 + 노란 스포트라이트 + [건너뛰기 ›] 튜토리얼이 뜬다.
 * 오버레이가 아래 버튼(방탈출이면 [시작] 버튼)을 덮어 로봇 클릭이 막히므로, 실제 사용자처럼
 *   data-testid="tutorial-skip" ([건너뛰기 ›]) 버튼을 직접 클릭해 닫고, 오버레이가 실제로 사라졌는지 확인한다.
 * (오버레이를 CSS/JS 로 숨기거나 클릭을 강제(force)하는 우회는 하지 않는다 — 사람이 누르는 그 버튼을 누른다)
 */
async function dismissGameTutorial(page, { waitMs = 5000 } = {}) {
  const tutorial = page.locator('[data-testid="game-tutorial"]').first();
  const seen = await tutorial.waitFor({ state: 'visible', timeout: waitMs }).then(() => true).catch(() => false);
  if (!seen) return { seen: false, closed: false, skipText: '', text: '' };
  const text = (await tutorial.innerText().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, 70);
  const skip = page.locator('[data-testid="tutorial-skip"]').first();
  const skipVisible = await skip.waitFor({ state: 'visible', timeout: 2500 }).then(() => true).catch(() => false);
  if (!skipVisible) return { seen: true, closed: false, skipText: '', text, detail: '건너뛰기 버튼이 보이지 않음' };
  const skipText = (await skip.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
  let clickErr = '';
  await skip.click({ timeout: 5000 }).catch((e) => { clickErr = String(e && e.message ? e.message : e).split('\n')[0].slice(0, 80); });
  const closed = await tutorial.waitFor({ state: 'hidden', timeout: 5000 }).then(() => true).catch(() => false);
  const detail = closed
    ? `"${text}" → [${skipText || '건너뛰기'}] 클릭 후 닫힘`
    : `[${skipText || '건너뛰기'}] 클릭했지만 튜토리얼이 닫히지 않음${clickErr ? ` — ${clickErr}` : ''}`;
  return { seen: true, closed, skipText, text, detail, clickErr };
}

/**
 * 첫 문까지 '실제 통로를 따라 걷는 칸수'(BFS) 와 맨해튼 거리를 잰다.
 *  - 출발 칸은 시작 직후 상태의 pos (영고·말문클릭·플레이온 (0,0), 배틀링고 (1,1))
 *  - 미로 칸의 n/e/s/w 는 true = 벽 (네 사이트 공통 형식)
 *  - '바로 옆' 판정은 실제로 1칸 만에 막히는지(통로 칸수) 로 본다 — 미로가 ㄱ자로 돌아오면
 *    좌표 맨해튼 거리는 1이어도 벽에 막혀 3칸을 걸어야 닿는 판이 있어서다(상세에 둘 다 적는다)
 */
async function doorDistanceInfo(page, hook) {
  return page.evaluate((h) => {
    const api = window[h];
    const st = api?.state?.();
    const lvl = api?.level?.();
    if (!st || !lvl) return null;
    const cols = Number(lvl.cols) || 0;
    const rows = Number(lvl.rows) || 0;
    const start = { x: st.pos?.x ?? 0, y: st.pos?.y ?? 0 };
    const cells = lvl.cells || [];
    const byPos = new Map();
    for (const c of cells) byPos.set(`${c.x},${c.y}`, c);
    const key = (x, y) => `${x},${y}`;
    const dist = new Map([[key(start.x, start.y), 0]]);
    const queue = [[start.x, start.y]];
    const dirs = [['n', 0, -1], ['e', 1, 0], ['s', 0, 1], ['w', -1, 0]];
    for (let i = 0; i < queue.length; i += 1) {
      const [x, y] = queue[i];
      const d = dist.get(key(x, y));
      const cell = byPos.get(key(x, y));
      if (!cell) continue;
      for (const [dir, dx, dy] of dirs) {
        if (cell[dir]) continue; // 벽
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
        const k = key(nx, ny);
        if (dist.has(k)) continue;
        dist.set(k, d + 1);
        queue.push([nx, ny]);
      }
    }
    const manhattan = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
    const doors = (lvl.doors || []).map((d) => ({
      id: d.id, x: d.x, y: d.y,
      steps: dist.has(key(d.x, d.y)) ? dist.get(key(d.x, d.y)) : null,
      manhattan: manhattan(d, start),
    }));
    const reachable = doors.filter((d) => d.steps != null);
    const nearest = [...reachable].sort((a, b) => a.steps - b.steps || a.manhattan - b.manhattan)[0] || null;
    const closestMan = [...doors].sort((a, b) => a.manhattan - b.manhattan)[0] || null;
    return { start, nearest, closestMan, total: doors.length };
  }, hook).catch(() => null);
}

/** 문제 창의 제한시간(초)을 훅 상태와 화면 타이머(data-total)에서 읽는다 */
async function quizTimeLimitInfo(page, hook) {
  const data = await page.evaluate((h) => {
    const st = window[h]?.state?.();
    const lvl = window[h]?.level?.();
    const q = st?.quiz || {};
    return {
      seconds: q.seconds ?? null,
      deadline: q.deadline ?? null,
      metaSeconds: lvl?.meta?.quizSeconds ?? null,
    };
  }, hook).catch(() => ({}));
  const timer = page.locator('[data-testid="escape-quiz-time"], [data-testid="escape-quiz-timer"]').first();
  const hasTimer = (await timer.count()) > 0 && (await timer.isVisible().catch(() => false));
  let domTotal = null;
  if (hasTimer) {
    const raw = await timer.getAttribute('data-total').catch(() => null);
    const n = Number(raw);
    if (Number.isFinite(n) && n > 0) domTotal = n;
  }
  return { hasTimer, domTotal, ...data };
}

/** 콘솔 오류 중 '점검과 무관한 소음'인지 판단(네트워크 차단·Firebase 연결 끊김·GitHub Pages SPA 404 대체 문서) */
function isNoiseConsoleError(text, locationUrl, pageUrl) {
  const t = String(text || '');
  if (/ERR_FAILED|ERR_BLOCKED|firestore|identitytoolkit|net::/i.test(t)) return true;
  if (locationUrl && /(firestore\.googleapis\.com|identitytoolkit\.googleapis\.com)/i.test(locationUrl)) return true;
  if (/status of 404/i.test(t)) {
    try {
      const failed = new URL(locationUrl);
      const cur = new URL(pageUrl);
      if (failed.origin === cur.origin && failed.pathname === cur.pathname) return true;
    } catch { /* 주소를 못 읽으면 오류로 남긴다 */ }
  }
  return false;
}

/** 훅으로 '아직 안 연 가장 가까운 문' 방향 한 칸을 계산한다 */
async function nextStepDir(page, hook) {
  return page.evaluate((h) => {
    const api = window[h];
    const st = api?.state?.();
    const lvl = api?.level?.();
    if (!st || !lvl) return null;
    const targets = (lvl.doors || []).filter((d) => !st.opened.includes(d.id));
    const target = targets[0] || lvl.exit;
    return api.nextStep(target);
  }, hook).catch(() => null);
}

/** 화면이 안 떴을 때 보고에 쓸 단서 — 문서 HTTP 코드·앱 루트 내용·번들 실패·콘솔 오류 */
async function screenDiagnostics(page, docStatus, netFails, errors) {
  const info = await page.evaluate(() => {
    const root = document.querySelector('#root');
    return {
      rootChildren: root ? root.children.length : -1,
      hash: location.hash || '-',
      bodyText: (document.body?.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 60),
    };
  }).catch(() => null);
  const bits = [];
  if (docStatus.length) bits.push(`문서 HTTP ${docStatus.slice(-2).join(' → ')}`);
  if (netFails.length) bits.push(`번들 실패 ${netFails.slice(0, 2).join(', ')}`);
  if (info) {
    bits.push(info.rootChildren === 0
      ? '앱이 그려지지 않음(#root 비어 있음)'
      : `#root ${info.rootChildren}개 노드 · ${info.hash}${info.bodyText ? ` · "${info.bodyText}"` : ''}`);
  }
  if (errors.length) bits.push(`콘솔 ${errors[0]}`);
  return bits.join(' · ') || '단서 없음';
}

/**
 * 방탈출 화면을 연다. 한 번 안 뜨면 새로 이동해 한 번 더 시도한다.
 * (GitHub Pages CDN 이 첫 요청에 빈 화면·5xx 를 돌려주는 일시 오류로 관제탑이 빨개진 적이 있다)
 * 두 번 다 안 뜨면 그때만 실패로 보고하고, 원인 단서를 detail 에 담는다.
 */
async function openScreen(page, cfg, docStatus, netFails, errors) {
  const t0 = Date.now();
  let detail = '';
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      await page.goto(cfg.url, { waitUntil: 'domcontentloaded', timeout: 40000 });
      await page.addStyleTag({ content: '*,*::before,*::after{animation-duration:0.001s !important;transition-duration:0.001s !important}' }).catch(() => {});
      const ok = await page.locator(`[data-testid="${cfg.requirePage}"]`).waitFor({ timeout: 25000 }).then(() => true).catch(() => false);
      if (ok) return { ok: true, ms: Date.now() - t0, attempt };
      detail = await screenDiagnostics(page, docStatus, netFails, errors);
    } catch (e) {
      detail = `이동 실패(${String(e.message || e).split('\n')[0].slice(0, 80)})`;
    }
    if (attempt === 1) console.log(`   ↻ 화면 열림 재시도 — ${detail}`);
  }
  return { ok: false, ms: Date.now() - t0, attempt: 2, detail };
}

function nowKst() {
  const d = new Date(Date.now() + 9 * 3600 * 1000);
  return d.toISOString().replace('Z', '+09:00');
}

async function playEscape(browser, id, cfg) {
  const cases = [];
  const add = (name, ok, detail = '', state) => {
    cases.push({ name, ok: !!ok, detail: String(detail || ''), state: state || (ok ? 'pass' : 'fail') });
    console.log(`   ${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  };

  const ctx = await browser.newContext({
    viewport: { width: 900, height: 1000 }, locale: 'ko-KR', timezoneId: 'Asia/Seoul',
  });
  ctx.setDefaultTimeout(15000);
  ctx.setDefaultNavigationTimeout(60000);
  // Firebase 실시간 호출은 로봇 점검에 필요 없다(오프라인이어도 게임은 돌아가야 한다).
  // 단, 배틀링고처럼 로그인 상태 확인이 먼저인 앱은 끊으면 화면이 안 뜨므로 그대로 둔다(allowFirebase).
  if (!cfg.allowFirebase) {
    await ctx.route('**/firestore.googleapis.com/**', (r) => r.abort());
    await ctx.route('**/identitytoolkit.googleapis.com/**', (r) => r.abort());
  }
  const page = await ctx.newPage();
  const errors = [];
  // 화면이 안 뜰 때 원인을 남기기 위한 기록 — 문서 응답 코드와 번들(.js/.css) 실패
  const docStatus = [];
  const netFails = [];
  page.on('response', (r) => {
    try {
      const req = r.request();
      if (req.resourceType() === 'document' && req.frame() === page.mainFrame()) {
        docStatus.push(`${r.status()} ${new URL(r.url()).pathname}`);
      }
    } catch { /* 주소를 못 읽으면 건너뛴다 */ }
  });
  page.on('requestfailed', (r) => {
    try {
      const u = new URL(r.url());
      if (/\.(m?js|css)(\?|$)/.test(u.pathname)) netFails.push(`${u.pathname} ${r.failure()?.errorText || ''}`.trim());
    } catch { /* 주소를 못 읽으면 건너뛴다 */ }
  });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const t = m.text();
    const where = m.location?.()?.url || '';
    if (/ERR_FAILED|ERR_BLOCKED|firestore|identitytoolkit|net::/i.test(t)) return;
    // Firebase Auth(identitytoolkit — 익명 로그인 400 포함)·Firestore 실시간 채널 콘솔 오류는 소음
    if (/(firestore\.googleapis\.com|identitytoolkit\.googleapis\.com)/i.test(where)) return;
    // GitHub Pages 는 SPA 경로(/escape/practice)에 404.html(index 복사본)을 돌려준다.
    // 그 문서 자체의 404 는 화면이 정상으로 뜨면 오류가 아니므로, 같은 주소의 404 만 건너뛴다.
    // 2026-12-24: 12/23 정식 도메인(battlelingo.com) 전환 후 github.io→battlelingo.com 리다이렉트를 거치므로
    // cfg.url(옛 github.io 주소)이 아니라 지금 보고 있는 페이지 주소(page.url())와 비교한다.
    if (/status of 404/i.test(t)) {
      try {
        const where = m.location?.()?.url || '';
        const failed = new URL(where);
        const pageUrl = new URL(page.url() || cfg.url);
        if (failed.origin === pageUrl.origin && failed.pathname === pageUrl.pathname) return;
      } catch { /* 주소를 못 읽으면 오류로 남긴다 */ }
    }
    // 어떤 리소스가 실패했는지 바로 보이게 실패 주소(경로)를 함께 남긴다 — 예: 404 () (/younggo-academy/asset-….png)
    let resPath = '';
    try { if (where && /Failed to load resource/i.test(t)) resPath = ` (${new URL(where).pathname})`; } catch { /* 주소를 못 읽으면 생략 */ }
    errors.push(`${t.slice(0, 160)}${resPath}`);
  });

  const t0 = Date.now();
  let screenOpened = false;
  try {
    const screen = await openScreen(page, cfg, docStatus, netFails, errors);
    screenOpened = screen.ok;
    add('화면 열림', screen.ok, screen.ok
      ? `${screen.ms}ms${screen.attempt > 1 ? ' (2번째 시도에 성공 — 첫 시도는 화면이 안 떴음)' : ''}`
      : `방탈출 화면이 뜨지 않음 — ${screen.detail}`);
    if (!screen.ok) throw new Error(`escape screen missing — ${screen.detail}`);

    // 0) 새 인터랙티브 튜토리얼 오버레이(2026-12-26) — 뜨면 실제 [건너뛰기] 버튼을 눌러 닫고 닫힘을 확인한다
    if (cfg.tutorialCase) {
      const tut = await dismissGameTutorial(page);
      if (tut.seen) add(cfg.tutorialCase, tut.closed, tut.detail);
      else add(cfg.tutorialCase, true, '튜토리얼 팝업 없음(이미 본 상태·자동 표시 꺼짐)');
      if (tut.seen && !tut.closed) throw new Error(`tutorial overlay did not close — ${tut.detail}`);
    }

    // 1) 방 만들기
    await page.click(`[data-testid="${cfg.courseTestId}"]`, { timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(300);
    await page.click(`[data-testid="${cfg.startTestId}"]`, { timeout: 15000 });
    const playing = await page.locator('[data-testid="escape-play"]').waitFor({ timeout: 30000 }).then(() => true).catch(() => false);
    add('방 만들기·시작', playing, playing ? `${cfg.courseLabel} 코스` : '시작 후 게임 화면 없음');
    if (!playing) throw new Error('play screen missing');
    await page.waitForTimeout(cfg.preWaitMs || 1200);

    const st0 = await page.evaluate((h) => window[h]?.state?.(), cfg.hook);
    const level0 = await page.evaluate((h) => window[h]?.level?.(), cfg.hook);
    const total = st0?.total || level0?.doorTotal || 0;
    add('시작 HUD 0/N', Number(total) > 0 && (st0?.opened || []).length === 0, `문 ${total}개 · HUD ${(st0?.opened || []).length}/${total}`);
    const sig0 = sig(level0);
    add('미로 생성', !!sig0, `미로 서명 ${sig0.length}자`);

    // 첫 문이 출발 칸 바로 옆(실제 통로 1칸)에 붙어 있지 않은지 — 2026-12-18 사이트 수정 확인
    const distInfo = await doorDistanceInfo(page, cfg.hook);
    if (distInfo?.nearest) {
      const d = distInfo.nearest;
      const okDoor = d.steps != null && d.steps >= 2;
      let doorDetail = `첫 문 ${d.id} (${d.x},${d.y}) — 출발 (${distInfo.start.x},${distInfo.start.y})에서 실제 ${d.steps == null ? '?' : d.steps}칸 · 맨해튼 ${d.manhattan}`;
      if (okDoor && d.manhattan === 1) doorDetail += ' (좌표 맨해튼 1이지만 벽으로 막힌 길목이라 1칸에 못 감)';
      if (!okDoor) doorDetail = `첫 문 ${d.id} (${d.x},${d.y})가 출발 (${distInfo.start.x},${distInfo.start.y})에서 실제 ${d.steps == null ? '?' : d.steps}칸(맨해튼 ${d.manhattan}) — 바로 옆에 붙음`;
      add('첫 문 출발 바로 옆 아님', okDoor, doorDetail);
    } else {
      add('첫 문 출발 바로 옆 아님', false, '미로에서 문 위치를 읽지 못함');
    }

    // 2) 이동 — 실제 키로 걷고, 걷는 동안 미로가 바뀌지 않는지
    let moved = 0;
    let sameMaze = true;
    for (let i = 0; i < 6; i += 1) {
      const dir = await page.evaluate((h) => {
        const api = window[h];
        const st = api?.state?.();
        const lvl = api?.level?.();
        if (!st || !lvl) return null;
        // 아직 안 연 가장 가까운 문 쪽으로 한 칸
        const blocked = (x, y) => (lvl.doors || []).some((d) => d.x === x && d.y === y && !st.opened.includes(d.id));
        const targets = (lvl.doors || []).filter((d) => !st.opened.includes(d.id));
        const target = targets[0] || lvl.exit;
        return api.nextStep(target);
      }, cfg.hook);
      if (!dir) break;
      await page.keyboard.press(KEY[dir]);
      await page.waitForTimeout(160);
      moved += 1;
      const nowSig = sig(await page.evaluate((h) => window[h]?.level?.(), cfg.hook));
      if (nowSig !== sig0) sameMaze = false;
      if (await quizVisible(page)) break;
    }
    const st1 = await page.evaluate((h) => window[h]?.state?.(), cfg.hook);
    add('이동', moved > 0, `${moved}칸 이동 · 위치 (${st1?.pos?.x}, ${st1?.pos?.y})`);
    add('이동 중 미로 0깜박임', sameMaze, sameMaze ? '걷는 동안 미로가 다시 만들어지지 않음' : '이동할 때마다 미로가 재생성됨');

    // 3) 문제 풀이 + 오답 잠금
    let quizSeen = false;
    let opened = 0;
    let wrongLock = null;
    let timeChecked = false;
    // 문제 창을 처음 본 시각 — answerDelayMs(문제 읽는 시간)만큼 기다린 뒤 답하는 기준
    let answerKey = '';
    let answerSeenAt = 0;
    for (let guard = 0; guard < (cfg.maxSteps || 40); guard += 1) {
      const hasQuiz = await quizVisible(page);
      if (process.env.DEBUG_ROBOT) console.log(`      · guard ${guard} quiz=${hasQuiz}`);
      if (!hasQuiz) {
        const dir = await page.evaluate((h) => {
          const api = window[h];
          const st = api?.state?.();
          const lvl = api?.level?.();
          if (!st || !lvl) return null;
          const targets = (lvl.doors || []).filter((d) => !st.opened.includes(d.id));
          const target = targets[0] || lvl.exit;
          return api.nextStep(target);
        }, cfg.hook);
        if (!dir) break;
        await page.keyboard.press(KEY[dir]);
        await page.waitForTimeout(180);
        continue;
      }
      quizSeen = true;
      const quiz = await page.evaluate((h) => window[h]?.state?.()?.quiz, cfg.hook);
      if (!quiz) break;

      // 문제를 읽는 시간 — 사이트가 '막 열린 창의 즉시 제출'을 무시하는 경우(배틀링고 260ms)를 피한다.
      // 오답 [확인] 뒤 새 문제로 다시 열린 창도 새 key 라 똑같이 기다린다.
      const quizAnswerKey = `${quiz.id || ''}:${quiz.step ?? 0}:${quiz.prompt || ''}`;
      if (quizAnswerKey !== answerKey) { answerKey = quizAnswerKey; answerSeenAt = Date.now(); }
      if (cfg.answerDelayMs) {
        const still = Number(cfg.answerDelayMs) - (Date.now() - answerSeenAt);
        if (still > 0) await page.waitForTimeout(still);
      }

      // 문제 제한시간 — 영고·말문클릭·플레이온은 45초 이상, 배틀링고 연습은 무제한
      if (!timeChecked) {
        timeChecked = true;
        const t = await quizTimeLimitInfo(page, cfg.hook);
        if (cfg.unlimitedQuizTime) {
          const unlimited = !t.hasTimer && t.seconds == null && t.deadline == null;
          add('문제 제한시간(연습 모드 무제한)', unlimited, unlimited ? '연습 모드 — 제한시간 없음(무제한)' : `제한시간이 생김(타이머 ${t.hasTimer ? '있음' : '없음'} · ${t.seconds ?? t.metaSeconds ?? '?'}초)`);
        } else {
          const totalSec = Number(t.domTotal || t.seconds || t.metaSeconds || 0);
          const okTime = totalSec >= 45;
          add('문제 제한시간 45초 이상', okTime, `제한시간 ${totalSec}초${t.domTotal ? ' (화면 타이머)' : t.seconds ? ' (퀴즈 상태)' : ' (코스 설정)'}`);
        }
      }

      // 첫 문제는 일부러 틀려 오답 잠금(1.5초)을 확인한다
      if (wrongLock === null) {
        const tClick0 = Date.now();
        await answerQuiz(page, quiz, { wrong: true });
        // 잠금 시간은 '오답이 눌러져 제출된 순간'부터 잰다 — 보기가 활성화되기를 기다리느라 클릭이 늦어진 시간은 빼야 한다
        const wrongClickAt = Date.now();
        const clickMs = wrongClickAt - tClick0;
        // 결과 표시가 뜰 때까지 잠깐 기다린다(사이트 병렬 실행으로 CPU 가 밀리면 화면이 늦다 — 최대 약 3초)
        let quizW = null;
        let res = '';
        for (let i = 0; i < 15; i += 1) {
          await page.waitForTimeout(150);
          quizW = await page.evaluate((h) => window[h]?.state?.()?.quiz, cfg.hook);
          res = String(quizW?.result || '') || await textIfAny(page, '[data-testid="escape-quiz-result"]');
          if (res) break;
        }
        const notice = await textIfAny(page, '[data-testid="escape-notice"]');
        const stW = await page.evaluate((h) => window[h]?.state?.(), cfg.hook);
        wrongLock = {
          res, notice,
          opened: (stW?.opened || []).length,
          wrong: stW?.wrong || 0,
          quizId: quiz.id,
          clickAt: wrongClickAt,
          clickMs,
          feedbackMs: Date.now() - wrongClickAt,
        };

        if (cfg.wrongKeepsModalOpen) {
          // 배틀링고 — 문제 창이 열린 채로 남는다.
          //  · 연습(혼자 공부): 2026-12-18(19:51)부터 오답이면 정답·해설을 보여 주고
          //    [확인 · 계속하기](escape-quiz-ack)를 누를 때까지 창을 유지하고, 누르면 창이 닫힌다.
          //  · 대회(방): escape-notice '틀렸어요! · 1.5s' 가 뜨고 1.5초 뒤 같은 창에서 새 문제.
          //  둘 다 본다 — 문제 유형(객관식·타이핑·문장 나열)이 달라도 통하도록 DOM 을 직접 본다.
          let sawLock = false;
          let unlockedAt = null;
          let ackSeen = false;
          let keptUntilAck = false;
          let ackCloseMs = null;
          while (Date.now() - wrongClickAt < 5500) {
            const stNow = await page.evaluate(() => {
              const q = document.querySelector('[data-testid="escape-quiz"]');
              if (!q) return { quiz: false };
              if (q.querySelector('[data-testid="escape-quiz-ack"]')) return { quiz: true, ack: true };
              if (q.querySelector('[data-testid="escape-notice"]')) return { quiz: true, locked: true };
              const el = q.querySelector('[data-testid="escape-quiz-option"], [data-testid="escape-quiz-typing-input"]');
              return { quiz: true, locked: !!(el && el.disabled) };
            }).catch(() => ({ quiz: false }));
            if (stNow.ack) {
              if (!ackSeen) ackSeen = true;
              // [확인] 전까지 해설 창이 1.3초 넘게 유지되는지 본다(저절로 닫히면 안 된다)
              if (!keptUntilAck && Date.now() - wrongClickAt >= 1300) keptUntilAck = true;
              if (keptUntilAck) {
                const clickAt = Date.now();
                await page.locator('[data-testid="escape-quiz-ack"]').first().click({ timeout: 3000 }).catch(async () => {
                  await page.evaluate(() => document.querySelector('[data-testid="escape-quiz-ack"]')?.click());
                });
                for (let i = 0; i < 25; i += 1) {
                  await page.waitForTimeout(60);
                  if (!(await quizVisible(page))) { ackCloseMs = Date.now() - clickAt; break; }
                }
                break;
              }
            } else if (stNow.locked) sawLock = true;
            else if (sawLock) { unlockedAt = Date.now(); break; }
            await page.waitForTimeout(100);
          }
          if (ackSeen) {
            // 연습 모드: [확인]을 누른 뒤 창이 닫히는 시간이 잠금 해제 시간이다.
            wrongLock.ackSeen = true;
            wrongLock.keptUntilAck = keptUntilAck;
            wrongLock.ackCloseMs = ackCloseMs;
            wrongLock.unlockMs = ackCloseMs;
            // 잠금 해제 후 재도전 — 창이 닫힌 뒤 같은 문을 다시 밀어 문제가 다시 열리는지
            let retryOk = false;
            if (ackCloseMs != null) {
              const doorId = quiz.id;
              for (let i = 0; i < 14 && !retryOk; i += 1) {
                const dir = await page.evaluate((arg) => {
                  const api = window[arg.h];
                  const st = api?.state?.();
                  const lvl = api?.level?.();
                  if (!st || !lvl) return null;
                  const d = (lvl.doors || []).find((x) => x.id === arg.doorId);
                  return d ? api.nextStep(d) : null;
                }, { h: cfg.hook, doorId });
                if (dir) await page.keyboard.press(KEY[dir]);
                await page.waitForTimeout(220);
                const q2 = await page.evaluate((h) => window[h]?.state?.()?.quiz, cfg.hook);
                if (q2) { retryOk = true; break; }
              }
            }
            wrongLock.retryOk = retryOk;
          } else {
            wrongLock.unlockMs = unlockedAt ? unlockedAt - wrongClickAt : null;
            // 잠금이 풀린 뒤 같은 문제를 다시 풀 수 있는지 — 지금 문제의 정답으로 한 번 더 푼다
            let retryOk = false;
            if (unlockedAt) {
              const qNow = await page.evaluate((h) => window[h]?.state?.()?.quiz, cfg.hook);
              if (qNow) {
                await answerQuiz(page, qNow, { wrong: false });
                for (let i = 0; i < 25; i += 1) {
                  await page.waitForTimeout(150);
                  const st2 = await page.evaluate((h) => window[h]?.state?.(), cfg.hook);
                  const q2 = st2?.quiz;
                  if ((st2?.opened || []).length > 0 || !q2 || /정답|correct/i.test(String(q2.result || ''))) { retryOk = true; break; }
                }
              }
            }
            wrongLock.retryOk = retryOk;
          }
          const stAfter = await page.evaluate((h) => window[h]?.state?.(), cfg.hook);
          if ((stAfter?.opened || []).length > 0) opened = (stAfter.opened || []).length;
          if (process.env.DEBUG_ROBOT) console.log('      · wrongLock(modalOpen)', JSON.stringify(wrongLock));
          if (opened > 0) break;
          continue;
        }

        // 영고·말문클릭·플레이온 — 오답 피드백 창이 스스로 닫히는 순간이 잠금 해제 시점이다(1.5초)
        //  · 2026-12-18(#40086)부터 혼자 공부(솔로)에서는 오답 창이 저절로 닫히지 않고
        //    [확인](escape-quiz-confirm)을 누를 때까지 정답·해설이 유지된다.
        //    → [확인] 버튼이 보이면 1.3초 넘게 창이 유지되는지 본 뒤 [확인]을 눌러 닫고,
        //      누른 뒤 1.5초 안에 창이 닫히는지(잠금 해제)를 잰다.
        //  · [확인] 버튼이 아직 없는 사이트는 예전처럼 스스로 닫히는 시간을 잰다.
        let closedAt = null;
        let confirmSeen = false;
        let keptUntilConfirm = false;
        let confirmCloseMs = null;
        while (Date.now() - wrongClickAt < 5500) {
          await page.waitForTimeout(100);
          if (!(await quizVisible(page))) { closedAt = Date.now(); break; }
          const confirmEl = page.locator('[data-testid="escape-quiz-confirm"], [data-testid="escape-quiz-ack"]').first();
          const hasConfirm = (await confirmEl.count().catch(() => 0)) > 0;
          if (hasConfirm && !confirmSeen) {
            confirmSeen = true;
            wrongLock.confirmShownMs = Date.now() - wrongClickAt;
          }
          if (confirmSeen && Date.now() - wrongClickAt >= 1300) {
            keptUntilConfirm = await quizVisible(page); // [확인] 전까지 자동으로 닫히지 않았나
            const confirmClickAt = Date.now();
            await confirmEl.click({ timeout: 3000 }).catch(async () => {
              await page.evaluate(() => (document.querySelector('[data-testid="escape-quiz-confirm"]') || document.querySelector('[data-testid="escape-quiz-ack"]'))?.click());
            });
            for (let i = 0; i < 25; i += 1) {
              await page.waitForTimeout(60);
              if (!(await quizVisible(page))) { closedAt = Date.now(); confirmCloseMs = closedAt - confirmClickAt; break; }
            }
            break;
          }
        }
        wrongLock.confirmSeen = confirmSeen;
        wrongLock.keptUntilConfirm = keptUntilConfirm;
        wrongLock.confirmCloseMs = confirmCloseMs;
        wrongLock.closeMs = closedAt ? closedAt - wrongClickAt : null;
        if (process.env.DEBUG_ROBOT) console.log('      · wrongLock(modalClose)', JSON.stringify(wrongLock));
        if (!closedAt) {
          // 5초가 지나도 창이 안 닫히면(잠금 이상) 강제로 닫고 다음 단계로
          await closeQuiz(page);
          await page.waitForTimeout(200);
        } else {
          // 창이 닫히자마자 같은 문으로 다시 들어가 본다 — 잠금이 풀렸으면 문제가 다시 열려야 한다
          let reopenedAt = null;
          let reopenedQuiz = null;
          const dirAgain = await nextStepDir(page, cfg.hook);
          if (dirAgain) {
            await page.evaluate(([h, d]) => window[h]?.move?.(d), [cfg.hook, dirAgain]);
            const reopenDeadline = Date.now() + 2000;
            while (Date.now() < reopenDeadline) {
              await page.waitForTimeout(80);
              const q = await page.evaluate((h) => window[h]?.state?.()?.quiz, cfg.hook);
              if (q) { reopenedAt = Date.now(); reopenedQuiz = q; break; }
            }
            if (!reopenedQuiz) {
              await page.keyboard.press(KEY[dirAgain]).catch(() => {});
              const kbDeadline = Date.now() + 1500;
              while (Date.now() < kbDeadline) {
                await page.waitForTimeout(100);
                const q = await page.evaluate((h) => window[h]?.state?.()?.quiz, cfg.hook);
                if (q) { reopenedAt = Date.now(); reopenedQuiz = q; break; }
              }
            }
          }
          wrongLock.reopenMs = reopenedAt ? reopenedAt - wrongClickAt : null;
          wrongLock.reopened = !!reopenedQuiz;
          wrongLock.reopenedQuizId = reopenedQuiz?.id || null;
          wrongLock.reopenedSame = !!(reopenedQuiz && String(reopenedQuiz.id) === String(quiz.id));
        }
        continue;
      }

      await answerQuiz(page, quiz, { wrong: false });
      await page.waitForTimeout(500);
      const quizNow = await page.evaluate((h) => window[h]?.state?.()?.quiz, cfg.hook);
      const resFromState = String(quizNow?.result || '');
      const res = resFromState || await textIfAny(page, '[data-testid="escape-quiz-result"]');
      const good = /정답|correct|보스 미션 성공|Boss mission cleared/i.test(res);
      await closeQuiz(page);
      await page.waitForTimeout(quiz.boss ? 700 : 500);
      const stQ = await page.evaluate((h) => window[h]?.state?.(), cfg.hook);
      opened = (stQ?.opened || []).length;
      // 정답을 맞혔는지는 '문이 실제로 열렸는지'(opened 증가)로 본다 — 사이트마다 정답 문구가 달라도 충분하다.
      // (예전에는 정답 문구까지 맞아야 멈춰서, 배틀링고가 문을 여러 개 연 뒤에야 끝나 3~4분씩 걸렸다)
      if (opened > 0) break;
    }
    add('잠긴 문 문제 표시', quizSeen, quizSeen ? '문에 닿아 문제가 열림' : '문제가 열리지 않음');
    if (wrongLock) {
      const wrongShown = /wrong|incorrect|아쉬워요|Not quite|틀렸|다시|오답/i.test(`${wrongLock.res} ${wrongLock.notice}`);
      add('오답 처리 표시', wrongShown, `${wrongLock.res || wrongLock.notice}`.slice(0, 60));
      const LIMIT_MS = 2500; // 1.5초 잠금 + 화면·폴링 여유(실측 ~1.6~1.8초)
      const HARD_MS = 5000;  // 5초 이상 갇히면 무조건 FAIL
      const clickNote = (wrongLock.clickMs || 0) > 1000 ? ` · 보기 클릭 대기 ${(wrongLock.clickMs / 1000).toFixed(1)}초` : '';
      if (cfg.wrongKeepsModalOpen) {
        if (wrongLock.unlockMs == null) {
          add('오답 후 1.5초 잠금 해제', false, `오답 뒤 ${HARD_MS / 1000}초가 지나도 보기가 잠긴 채(잠금 해제 안 됨)${clickNote}`);
        } else if (wrongLock.unlockMs > LIMIT_MS) {
          add('오답 후 1.5초 잠금 해제', false, `잠금 해제까지 ${(wrongLock.unlockMs / 1000).toFixed(1)}초 — 1.5초 기준 초과${wrongLock.unlockMs >= HARD_MS ? ` (${HARD_MS / 1000}초 이상 갇힘)` : ''}${clickNote}`);
        } else {
          add('오답 후 1.5초 잠금 해제', true, wrongLock.ackSeen
            ? `오답 해설을 [확인] 전까지 유지(${wrongLock.keptUntilAck ? '유지됨' : '유지 안 됨'}) · [확인] 뒤 ${(Number(wrongLock.ackCloseMs) / 1000).toFixed(2)}초 만에 창이 닫힘(잠금 해제)`
            : `오답 뒤 ${(wrongLock.unlockMs / 1000).toFixed(1)}초 만에 잠금 해제(보기 다시 누를 수 있음)${clickNote}`);
        }
        add('잠금 해제 후 재도전', !!wrongLock.retryOk, wrongLock.retryOk
          ? (wrongLock.ackSeen ? '창이 닫힌 뒤 같은 문을 다시 밀어 문제가 다시 열림(재도전 가능)' : '잠금 해제 뒤 정답을 다시 눌러 진행됨')
          : (wrongLock.ackSeen ? '창이 닫힌 뒤 같은 문을 다시 밀어도 문제가 열리지 않음' : '잠금 해제 뒤 정답을 다시 눌러도 진행되지 않음'));
      } else {
        if (wrongLock.confirmSeen) {
          add('오답 공부 모드: [확인] 전까지 해설 유지', wrongLock.keptUntilConfirm && wrongLock.confirmShownMs <= 2500,
            wrongLock.keptUntilConfirm ? `오답 뒤 ${(wrongLock.confirmShownMs / 1000).toFixed(1)}초에 [확인] 표시 · 1.3초 넘게 해설 창 유지` : '오답 창이 [확인] 전에 닫힘');
          add('오답 후 1.5초 잠금 해제', wrongLock.confirmCloseMs != null && wrongLock.confirmCloseMs <= 1500,
            wrongLock.confirmCloseMs != null ? `[확인]을 누른 뒤 ${(wrongLock.confirmCloseMs / 1000).toFixed(2)}초 만에 창이 닫힘(잠금 해제)` : '[확인]을 눌러도 오답 창이 닫히지 않음');
        } else if (wrongLock.closeMs == null) {
          add('오답 후 1.5초 잠금 해제', false, `오답 뒤 ${HARD_MS / 1000}초가 지나도 오답 창이 닫히지 않음(잠금 해제 안 됨)${clickNote}`);
        } else if (wrongLock.closeMs > LIMIT_MS) {
          add('오답 후 1.5초 잠금 해제', false, `오답 창이 ${(wrongLock.closeMs / 1000).toFixed(1)}초에야 닫힘 — 1.5초 기준 초과${wrongLock.closeMs >= HARD_MS ? ` (${HARD_MS / 1000}초 이상 갇힘)` : ''}${clickNote}`);
        } else {
          add('오답 후 1.5초 잠금 해제', true, `오답 뒤 ${(wrongLock.closeMs / 1000).toFixed(1)}초 만에 잠금 해제(피드백 창 닫힘)${clickNote}`);
        }
        if (wrongLock.reopened) {
          add('잠금 해제 후 재도전', true, `잠금 해제 뒤 ${(wrongLock.reopenMs / 1000).toFixed(1)}초에 같은 문 문제가 다시 열림(문제 ${wrongLock.reopenedQuizId}${wrongLock.reopenedSame ? ' · 같은 문제' : ' · 새 문제'})`);
        } else if (wrongLock.closeMs == null) {
          add('잠금 해제 후 재도전', false, '잠금이 풀리지 않아 다시 도전하지 못함');
        } else {
          add('잠금 해제 후 재도전', false, '피드백 창이 닫힌 뒤 같은 문을 다시 밀어도 문제가 열리지 않음');
        }
      }
      add('오답 시 문 안 열림', wrongLock.opened === 0, `오답 뒤 열린 문 ${wrongLock.opened}개`);
    } else {
      add('오답 후 1.5초 잠금 해제', false, '오답 시험을 못 함');
    }
    add('정답 → 문 열림', opened > 0, `열린 문 ${opened}/${total}`);

    // 4) 새로고침 — 앱이 다시 기동하는지 확인.
    //    최근 앱들은 진행 중이던 혼자 판을 '이어하기'로 복원한다(말문클릭·플레이온 2026-12-16).
    //    이어하기로 바로 게임 화면이 뜨면 '나가기'로 설정으로 돌아가 새 판을 다시 시작해 본다.
    await page.reload({ waitUntil: 'domcontentloaded' });
    const booted = await page.locator(`[data-testid="${cfg.requirePage}"], [data-testid="escape-play"]`).first().waitFor({ timeout: 45000 }).then(() => true).catch(() => false);
    const inPlayAfterReload = booted && !(await page.locator(`[data-testid="${cfg.requirePage}"]`).count());
    let reloadDetail = booted ? '새로고침 뒤 화면 정상' : '새로고침 뒤 화면 없음';
    if (inPlayAfterReload) {
      const stR = await page.evaluate((h) => window[h]?.state?.(), cfg.hook);
      reloadDetail = `새로고침 뒤 이어하기 복원 — HUD ${(stR?.opened || []).length}/${stR?.total ?? 0}`;
      const left = await page.locator('[data-testid="escape-play"] button:has-text("나가기")').first().click({ timeout: 5000 }).then(() => true).catch(() => false);
      if (left) await page.locator(`[data-testid="${cfg.requirePage}"]`).waitFor({ timeout: 12000 }).catch(() => {});
    }
    const setupBack = booted && (await page.locator(`[data-testid="${cfg.requirePage}"]`).count()) > 0;
    add('새로고침 복원(앱 기동)', booted, reloadDetail);
    if (setupBack) {
      // 이어하기 화면이 사라진 것을 확인한 뒤에 새 판을 시작한다
      // (겉괴기만 남은 게임 화면을 '새 판'으로 착각하면 이어하기 HUD 를 새 판 점수로 읽어 실패로 새는 일이 있었다).
      await page.locator('[data-testid="escape-play"]').first().waitFor({ state: 'detached', timeout: 8000 }).catch(() => {});
      await page.click(`[data-testid="${cfg.courseTestId}"]`, { timeout: 8000 }).catch(() => {});
      await page.waitForTimeout(250);
      await page.click(`[data-testid="${cfg.startTestId}"]`, { timeout: 12000 }).catch(() => {});
      const restarted = await page.locator('[data-testid="escape-play"]').waitFor({ timeout: 20000 }).then(() => true).catch(() => false);
      // 새 판이 0/문개수 로 서는지 — 화면이 막 뜬 순간엔 아직 이전 판 ref 가 남을 수 있어 잠시 기다린다.
      const fresh = restarted ? await (async () => {
        const t0 = Date.now();
        let last = null;
        while (Date.now() - t0 < 8000) {
          last = await page.evaluate((h) => window[h]?.state?.(), cfg.hook);
          if (last && Number(last.total || 0) > 0 && (last.opened || []).length === 0) return last;
          await page.waitForTimeout(250);
        }
        return last;
      })() : null;
      add('새로고침 뒤 새 판 0/N', restarted && !!fresh && (fresh.opened || []).length === 0, restarted ? `HUD ${(fresh?.opened || []).length}/${fresh?.total}` : '다시 시작 실패');
    } else if (inPlayAfterReload) {
      const st2 = await page.evaluate((h) => window[h]?.state?.(), cfg.hook);
      const resumedOk = !!st2 && Number(st2.total || 0) > 0;
      add('새로고침 뒤 새 판 0/N', resumedOk, resumedOk ? `이어하기 상태 유효 — HUD ${(st2?.opened || []).length}/${st2?.total} (나가기 버튼 없음)` : '이어하기 상태를 읽지 못함');
    }
    add('콘솔 에러 0건', errors.length === 0, errors.slice(0, 2).join(' | '));
  } catch (e) {
    // 화면 자체가 안 떴으면 '화면 열림' 실패 하나로 충분하다(같은 원인을 두 줄로 세지 않는다).
    if (screenOpened) add('플레이 진행', false, String(e.message || e).slice(0, 140));
  }
  await ctx.close().catch(() => {});
  // 공개 화면(홈·battlelingo.com·/1219)·버그 신고 버튼은 방탈출과 별개로 확인한다.
  if (cfg.publicChecks) {
    const pub = await checkPublicScreens(browser, cfg.publicChecks);
    for (const item of pub) {
      cases.push(item);
      console.log(`   ${item.ok ? 'PASS' : 'FAIL'}  ${item.name}${item.detail ? ` — ${item.detail}` : ''}`);
    }
  }
  // 로그인 안쪽(마이페이지·학습/게임 이력·오답노트·플레이온 학원 포털) — QA/데모 계정으로 1회씩 방문
  if (cfg.insideCheck) {
    let inside = [];
    try {
      inside = await cfg.insideCheck(browser);
    } catch (e) {
      inside = [{ name: '로그인 안쪽 점검', ok: false, detail: String(e.message || e).slice(0, 140), state: 'fail' }];
    }
    for (const item of inside) {
      cases.push(item);
      console.log(`   ${item.ok ? 'PASS' : 'FAIL'}  ${item.name}${item.detail ? ` — ${item.detail}` : ''}`);
    }
  }
  return { cases, ms: Date.now() - t0 };
}

/** 입력창에 값을 넣는다 — 애니메이션 때문에 fill 이 멈추는 경우가 있어 네이티브 setter 로 넣는다 */
async function typeInto(page, selector, value) {
  const input = page.locator(selector).first();
  await input.waitFor({ state: 'visible', timeout: 12000 });
  await input.evaluate((el, v) => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
    if (setter) setter.call(el, v);
    else el.value = v;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
}

/** 클릭이 애니메이션에 막히면 force 로 한 번 더 시도. 없으면 false */
async function clickFirst(page, selector, timeout = 8000) {
  const el = page.locator(selector).first();
  try {
    await el.waitFor({ state: 'visible', timeout });
    await el.click({ timeout: 6000 });
    return true;
  } catch {
    try {
      await el.click({ force: true, timeout: 4000 });
      return true;
    } catch {
      return false;
    }
  }
}

/**
 * 화면의 문제를 정답/오답으로 푼다 (객관식·타이핑·문장 나열 공통)
 * 문제 창이 게임 타이머로 닫히는 경우가 있어, 실패해도 예외를 던지지 않고 false 를 돌려준다.
 */
async function answerQuiz(page, quiz, { wrong }) {
  const type = quiz.type || 'choice';
  if (process.env.DEBUG_ROBOT) console.log(`      · answerQuiz(${type}) wrong=${wrong} quizId=${quiz.id} answer=${JSON.stringify(quiz.answer)} options=${JSON.stringify(quiz.options)} tokens=${JSON.stringify(quiz.tokens)}`);
  try {
    if (type === 'typing') {
      await typeInto(page, '[data-testid="escape-quiz-typing-input"]', wrong ? 'zzzz-wrong' : String(quiz.answer || ''));
      return await clickFirst(page, '[data-testid="escape-quiz-submit"]');
    }
    if (type === 'order') {
      const chips = page.locator('[data-testid="escape-quiz-order-chip"]');
      const n = await chips.count();
      if (wrong) {
        for (let i = n - 1; i >= 0; i -= 1) {
          if (await chips.count() <= i) break;
          await chips.nth(i).click({ timeout: 5000 }).catch(() => {});
        }
      } else {
        const want = String(quiz.answer || '').replace(/[.,!?;:]/g, '').split(/\s+/).filter(Boolean);
        for (const word of want) {
          const cnt = await chips.count();
          let picked = -1;
          for (let i = 0; i < cnt; i += 1) {
            const text = (await chips.nth(i).textContent()).trim().replace(/[.,!?;:]/g, '');
            if (text === word) { picked = i; break; }
          }
          if (picked >= 0) await chips.nth(picked).click({ timeout: 5000 }).catch(() => {});
        }
      }
      return await clickFirst(page, '[data-testid="escape-quiz-submit"]');
    }
    // 보기 버튼의 data-testid 는 사이트마다 다르다.
    //  · 영고·말문클릭·배틀링고: escape-quiz-option (고정)
    //  · 플레이온: escape-quiz-option-0·1·2… (2026-12-17 중계 개편 때 번호가 붙었다)
    //  → 앞부분 일치(^=)로 모두 잡는다.
    const opts = page.locator('[data-testid^="escape-quiz-option"]');
    const count = await opts.count();
    const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
    // 보기 버튼 안에 번호 배지(1·2·3)가 같이 들어 있는 사이트가 있어(배틀링고·플레이온),
    // 훅이 알려 주는 보기 목록(quiz.options)을 먼저 쓰고, 없으면 data-choice → 마지막 span(보기 글자) → textContent 순으로 읽는다.
    const texts = await opts.evaluateAll((els) => els.map((el) => {
      const choice = el.getAttribute('data-choice');
      if (choice != null) return choice;
      const spans = [...el.querySelectorAll('span')];
      return (spans.length ? spans[spans.length - 1].textContent : el.textContent) || '';
    }));
    const hookOptions = Array.isArray(quiz.options) ? quiz.options.map(norm) : [];
    const answer = norm(quiz.answer);
    let idx = -1;
    if (hookOptions.length === count && count > 0) {
      idx = wrong ? hookOptions.findIndex((t) => t !== answer) : hookOptions.findIndex((t) => t === answer);
    }
    if (idx < 0) {
      idx = wrong ? texts.findIndex((t) => norm(t) !== answer) : texts.findIndex((t) => norm(t) === answer);
    }
    if (idx < 0 && wrong) idx = 0;
    if (idx < 0) idx = 0;
    if (process.env.DEBUG_ROBOT) console.log(`      · answerQuiz(choice) wrong=${wrong} quizId=${quiz.id} answer=${JSON.stringify(answer)} hookOptions=${JSON.stringify(hookOptions)} texts=${JSON.stringify(texts)} count=${count} idx=${idx}`);
    try {
      await opts.nth(idx).click({ timeout: 6000 });
    } catch {
      await opts.nth(idx).click({ force: true, timeout: 4000 });
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * 정답을 낸 뒤 문제 창을 닫는다.
 * 사이트마다 닫는 방식이 달라 순서대로 시도한다: 다음 문제 → 닫기 → 확인(submit) 재클릭.
 */
async function closeQuiz(page) {
  // 2026-12-18 혼자 공부 오답 창은 [확인]을 눌러야 닫힌다 — 사이트마다 확인 버튼 이름이 달라 둘 다 찾는다
  const confirmEl = page.locator('[data-testid="escape-quiz-confirm"], [data-testid="escape-quiz-ack"]').first();
  if (await confirmEl.count()) {
    await confirmEl.click({ timeout: 5000 }).catch(async () => { await page.evaluate(() => (document.querySelector('[data-testid="escape-quiz-confirm"]') || document.querySelector('[data-testid="escape-quiz-ack"]'))?.click()); });
    await page.waitForTimeout(200);
    if (!(await page.locator('[data-testid="escape-quiz"]').count())) return;
  }
  for (const sel of ['[data-testid="escape-quiz-next"]', '[data-testid="escape-quiz-close"]']) {
    const el = page.locator(sel).first();
    if (await el.count()) {
      await el.click({ timeout: 5000 }).catch(async () => { await el.click({ force: true, timeout: 3000 }).catch(() => {}); });
      await page.waitForTimeout(200);
      if (!(await page.locator('[data-testid="escape-quiz"]').count())) return;
    }
  }
  // 결과가 뜬 뒤 '확인'을 한 번 더 눌러야 닫히는 화면(플레이온) 대응
  const submit = page.locator('[data-testid="escape-quiz-submit"]').first();
  if (await submit.count()) {
    const enabled = !(await submit.isDisabled().catch(() => true));
    if (enabled) {
      await submit.click({ timeout: 5000 }).catch(async () => { await submit.click({ force: true, timeout: 3000 }).catch(() => {}); });
      await page.waitForTimeout(250);
    }
  }
}

/** 공개 화면(홈·battlelingo.com·/1219)과 🐛 버그 신고 버튼·JS 오류 확인 — 방탈출과 별개 항목 */
async function visitPublic(page, url) {
  // 429 Too Many Requests — 사이트 장애가 아니라 '짧은 시간에 여러 번 연 방문자'에게 걸리는 임시 제한이다.
  // (12-21 검수 중 battlelingo.com 이 429 를 몇 번 돌려줌.) Retry-After(초)가 있으면 그만큼(최대 15초),
  // 없으면 5초 쉬었다 다시 한 번 연다. 최대 3번까지 시도하고, 그래도 429 면 정직하게 실패로 남긴다.
  let res = null;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    res = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => null);
    if (!res || res.status() !== 429 || attempt === 3) break;
    const ra = Number(res.headers?.()?.['retry-after']);
    const waitSec = Number.isFinite(ra) && ra > 0 ? Math.min(15, ra) : 5;
    await page.waitForTimeout(waitSec * 1000);
  }
  await page.waitForTimeout(2500);
  const title = await page.title();
  const body = (await page.textContent('body').catch(() => '') || '').replace(/\s+/g, ' ').trim();
  const notFound = /404|not found|does not exist/i.test(body.slice(0, 200));
  return {
    ok: !!res && res.ok() && !notFound,
    detail: `${res ? res.status() : '연결 실패'} · ${title.slice(0, 30)}`,
    bugBtn: (await page.locator('#bmn-bug-btn').count()) > 0,
  };
}

async function checkPublicScreens(browser, cfg) {
  const cases = [];
  const add = (name, ok, detail = '', state) => {
    cases.push({ name, ok: !!ok, detail: String(detail || ''), state: state || (ok ? 'pass' : 'fail') });
  };
  const ctx = await browser.newContext({ viewport: { width: 900, height: 1000 }, locale: 'ko-KR', timezoneId: 'Asia/Seoul' });
  const errors = [];
  const openPage = async () => {
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    return p;
  };
  let page = await openPage();
  try {
    let bugBtnSeen = 0;
    const urls = [cfg.url, ...(cfg.extra || [])];
    for (const url of urls) {
      const target = new URL(url);
      const label = `${target.host}${target.pathname}`;
      // 무거운 화면(3D·앱 셸)은 렌더러가 한 번씩 죽는 경우가 있다 — 그때만 페이지를 새로 열어 한 번 더 본다.
      let out = await visitPublic(page, url).catch((e) => ({ crash: true, detail: String(e.message || e).slice(0, 80) }));
      if (out.crash) {
        await page.close().catch(() => {});
        page = await openPage();
        out = await visitPublic(page, url).catch((e) => ({ ok: false, detail: String(e.message || e).slice(0, 80) }));
      }
      add(`공개 화면 ${label}`, !!out.ok, `${out.detail || ''}`.trim());
      if (out.bugBtn) bugBtnSeen += 1;
    }
    add('버그 신고 버튼', bugBtnSeen > 0, `${bugBtnSeen}/${urls.length}개 화면에 🐛 버그 신고 버튼`);
    add('공개 화면 JS 오류 0건', errors.length === 0, errors.slice(0, 2).join(' | '));
  } catch (e) {
    add('공개 화면 점검', false, String(e.message || e).slice(0, 140));
  }
  await ctx.close().catch(() => {});
  return cases;
}

/* ── 로그인 안쪽 점검 — QA/데모 계정으로 로그인해 마이페이지·이력·오답노트·플레이온 포털 확인 ── */

/** 로그인 안쪽 점검용 새 컨텍스트 (로그인에 Firebase 가 필요하므로 차단하지 않는다) */
async function insideContext(browser, initScript) {
  const ctx = await browser.newContext({ viewport: { width: 900, height: 1000 }, locale: 'ko-KR', timezoneId: 'Asia/Seoul' });
  ctx.setDefaultTimeout(15000);
  ctx.setDefaultNavigationTimeout(60000);
  if (initScript) await ctx.addInitScript(initScript);
  return ctx;
}

/** 로그인 직후 앱이 스스로 해시를 바꾸는 중이면 goto 가 '다른 이동에 끊김'으로 실패한다 — 잠깐 기다렸다 다시 연다 */
async function gotoInside(page, url) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
      return true;
    } catch (e) {
      const msg = String(e?.message || e);
      if (!/interrupted by another navigation/i.test(msg)) throw e;
      await page.waitForTimeout(450);
    }
  }
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  return true;
}

/** 로그인 안쪽 페이지의 콘솔·런타임 오류를 모은다(차단·Firebase 연결 끊김·SPA 404 대체 문서 같은 소음 제외) */
function attachInsideErrors(page, errors, tag = '') {
  const prefix = tag ? `${tag} ` : '';
  page.on('pageerror', (e) => errors.push(`${prefix}${String(e.message || e).slice(0, 140)}`));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const text = m.text();
    const loc = m.location?.()?.url || '';
    if (isNoiseConsoleError(text, loc, page.url())) return;
    errors.push(`${prefix}${text.slice(0, 140)}`);
  });
}

function insideCase(name, ok, detail = '') {
  return { name, ok: !!ok, detail: String(detail || ''), state: ok ? 'pass' : 'fail' };
}

/** 영고 — 데모 역할 '학생(이하늘)'으로 마이페이지(#/dashboard)·학습 성적표(#/my-report)·오답노트(#/wrong-notebook) */
async function checkInsideYounggo(browser) {
  const cases = [];
  const ctx = await insideContext(browser, () => { try { localStorage.setItem('younggo_demo_role_v3', 'learner'); } catch { /* noop */ } });
  const errors = [];
  const page = await ctx.newPage();
  attachInsideErrors(page, errors);
  const base = 'https://henry88587113-tech.github.io/speak-young-go/';
  try {
    let t0 = Date.now();
    await gotoInside(page, `${base}#/dashboard`);
    const dash = await page.waitForFunction(() => {
      const h = document.querySelector('h1');
      return !!h && /안녕하세요/.test(h.textContent || '') && /이하늘/.test(document.body?.innerText || '');
    }, null, { timeout: 25000 }).then(() => true).catch(() => false);
    const dashH1 = (await page.locator('h1').first().innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
    cases.push(insideCase('로그인 안쪽 마이페이지', dash, dash ? `${Date.now() - t0}ms · "${dashH1.slice(0, 40)}"` : `대시보드가 로그인 상태로 뜨지 않음(h1 "${dashH1.slice(0, 40)}")`));

    t0 = Date.now();
    await gotoInside(page, `${base}#/my-report`);
    const report = await page.waitForFunction(() => /내 학습 성적표/.test(document.body?.innerText || ''), null, { timeout: 25000 }).then(() => true).catch(() => false);
    cases.push(insideCase('로그인 안쪽 학습 이력', report, report ? `${Date.now() - t0}ms · 내 학습 성적표` : '학습 성적표 화면이 뜨지 않음'));

    t0 = Date.now();
    await gotoInside(page, `${base}#/wrong-notebook`);
    const wnReady = await page.locator('[data-testid="wrong-notebook-page"]').waitFor({ timeout: 25000 }).then(() => true).catch(() => false);
    const guestNotice = wnReady && (await page.locator('[data-testid="wrong-empty-guest-notice"]').count()) > 0;
    const wnH1 = (await page.locator('h1').first().innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
    cases.push(insideCase('로그인 안쪽 오답노트(망각곡선)', wnReady && !guestNotice, wnReady ? (guestNotice ? '로그아웃 상태로 표시됨(로그인 확인 실패)' : `${Date.now() - t0}ms · "${wnH1.slice(0, 30)}"`) : '오답노트 화면이 뜨지 않음'));
  } catch (e) {
    cases.push(insideCase('로그인 안쪽 점검', false, String(e.message || e).slice(0, 140)));
  }
  cases.push(insideCase('로그인 안쪽 콘솔 에러 0건', errors.length === 0, errors.slice(0, 2).join(' | ')));
  await ctx.close().catch(() => {});
  return cases;
}

/** 말문클릭 — QA 계정(admin@malmunclick.com)으로 로그인해 마이페이지(#/my-learning)·오답노트(#/wrong-notebook) */
async function checkInsideMalmun(browser) {
  const cases = [];
  const ctx = await insideContext(browser);
  const errors = [];
  const page = await ctx.newPage();
  attachInsideErrors(page, errors);
  const base = 'https://henry88587113-tech.github.io/korean-click-flow/';
  try {
    let t0 = Date.now();
    await gotoInside(page, `${base}#/login`);
    await page.locator('input[type="email"]').first().waitFor({ state: 'visible', timeout: 25000 });
    await page.locator('input[type="email"]').first().fill('admin@malmunclick.com');
    await page.locator('input[type="password"]').first().fill('MalmunClick2026!');
    await page.locator('button[type="submit"]').first().click();
    const loggedIn = await page.waitForFunction(() => !location.hash.startsWith('#/login'), null, { timeout: 25000 }).then(() => true).catch(() => false);
    await page.waitForTimeout(500);
    cases.push(insideCase('로그인 안쪽 로그인(QA 계정)', loggedIn, loggedIn ? `${Date.now() - t0}ms · admin@malmunclick.com` : `로그인 화면을 벗어나지 못함(${page.url().split('#')[1] || page.url()})`));

    t0 = Date.now();
    await gotoInside(page, `${base}#/my-learning`);
    const waitMy = () => page.waitForFunction(() => /나의 학습/.test(document.body?.innerText || '') && /admin@malmunclick\.com/.test(document.body?.innerText || ''), null, { timeout: 20000 }).then(() => true).catch(() => false);
    let my = await waitMy();
    if (!my) {
      // 로그인 직후 Firebase 인증 상태가 화면에 반영되기 전에 열렸으면 한 번 새로고침해 다시 본다
      await page.waitForTimeout(600);
      await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
      my = await waitMy();
    }
    const myBody = (await page.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ');
    cases.push(insideCase('로그인 안쪽 마이페이지·학습 이력', my, my ? `${Date.now() - t0}ms · 나의 학습(admin@malmunclick.com)` : `마이페이지가 로그인 상태로 뜨지 않음 — ${page.url().split('#')[1] || page.url()} · "${myBody.slice(0, 90)}"`));

    t0 = Date.now();
    await gotoInside(page, `${base}#/wrong-notebook`);
    const wn = await page.waitForFunction(() => /내 오답노트/.test(document.body?.innerText || ''), null, { timeout: 25000 }).then(() => true).catch(() => false);
    cases.push(insideCase('로그인 안쪽 오답노트(망각곡선)', wn, wn ? `${Date.now() - t0}ms · 내 오답노트` : '오답노트 화면이 뜨지 않음'));
  } catch (e) {
    cases.push(insideCase('로그인 안쪽 점검', false, String(e.message || e).slice(0, 140)));
  }
  cases.push(insideCase('로그인 안쪽 콘솔 에러 0건', errors.length === 0, errors.slice(0, 2).join(' | ')));
  await ctx.close().catch(() => {});
  return cases;
}

/** 플레이온 — 데모 역할 원장(owner)·학생(student)으로 학원 포털·오답노트·학습 이력 */
async function checkInsidePlayon(browser) {
  const cases = [];
  const errors = [];
  const base = 'https://henry88587113-tech.github.io/younggo-academy/';

  const ctxOwner = await insideContext(browser, () => { try { localStorage.setItem('younggo_academy_demo_role_v2', 'owner'); } catch { /* noop */ } });
  const pOwner = await ctxOwner.newPage();
  attachInsideErrors(pOwner, errors, '[원장]');
  try {
    let t0 = Date.now();
    await gotoInside(pOwner, `${base}#/academy/dashboard`);
    const portal = await pOwner.waitForFunction(() => {
      const t = document.body?.innerText || '';
      return /에이스 영어학원/.test(t) && /Dashboard/.test(t) && /원장/.test(t);
    }, null, { timeout: 25000 }).then(() => true).catch(() => false);
    cases.push(insideCase('로그인 안쪽 플레이온 학원 포털', portal, portal ? `${Date.now() - t0}ms · 에이스 영어학원 Dashboard(원장)` : '학원 포털이 원장 역할로 뜨지 않음'));

    t0 = Date.now();
    await gotoInside(pOwner, `${base}#/academy/wrong-notebook`);
    const wn = await pOwner.locator('[data-testid="academy-wrong-notebook-page"]').waitFor({ timeout: 25000 }).then(() => true).catch(() => false);
    cases.push(insideCase('로그인 안쪽 플레이온 학생 오답노트', wn, wn ? `${Date.now() - t0}ms · 학생 오답노트` : '학생 오답노트 화면이 뜨지 않음'));
  } catch (e) {
    cases.push(insideCase('로그인 안쪽 플레이온(원장)', false, String(e.message || e).slice(0, 140)));
  }
  await ctxOwner.close().catch(() => {});

  const ctxStudent = await insideContext(browser, () => { try { localStorage.setItem('younggo_academy_demo_role_v2', 'student'); } catch { /* noop */ } });
  const pStudent = await ctxStudent.newPage();
  attachInsideErrors(pStudent, errors, '[학생]');
  try {
    const t0 = Date.now();
    await gotoInside(pStudent, `${base}#/student/history`);
    const hist = await pStudent.waitForFunction(() => /학습 이력/.test(document.body?.innerText || '') && /박주은/.test(document.body?.innerText || ''), null, { timeout: 25000 }).then(() => true).catch(() => false);
    const h1 = (await pStudent.locator('h1').first().innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
    cases.push(insideCase('로그인 안쪽 학생 학습 이력', hist, hist ? `${Date.now() - t0}ms · "${h1.slice(0, 30)}"` : '학생 학습 이력 화면이 뜨지 않음'));
  } catch (e) {
    cases.push(insideCase('로그인 안쪽 플레이온(학생)', false, String(e.message || e).slice(0, 140)));
  }
  await ctxStudent.close().catch(() => {});

  cases.push(insideCase('로그인 안쪽 콘솔 에러 0건', errors.length === 0, errors.slice(0, 2).join(' | ')));
  return cases;
}

/** 배틀링고 이식판(GitHub Pages) — QA 계정(<운영진 이메일>)으로 로그인해 마이페이지(/mypage) */
/** 12/19 본 대회(battlelingo.com)는 절대 건드리지 않는다 — battlelingo-app 프로젝트만 본다 */
async function checkInsideBattlelingo(browser) {
  const cases = [];
  const ctx = await insideContext(browser); // 로그인에 Firebase 가 필요하므로 차단하지 않는다
  const errors = [];
  const page = await ctx.newPage();
  attachInsideErrors(page, errors);
  const base = 'https://henry88587113-tech.github.io/battlelingo-app';
  try {
    const adminEmail = process.env.BATTLELINGO_ADMIN_EMAIL || '';
    const adminPw = process.env.BATTLELINGO_ADMIN_PASSWORD || '';
    if (!adminEmail || !adminPw) {
      // 12/19 보안 정리(199121f)로 비밀번호 리터럴을 환경변수로 바꿨다 — 예약 실행(run-robot.sh)이 이 값들을
      // 넘기지 않으면 빈 칸으로 로그인을 시도해 '사이트 고장'처럼 보인다. 원인을 분명히 남긴다.
      // 2026-12-21 Firebase Auth 이메일/비밀번호 전환 이후 이 계정은 Firebase Authentication 에 있어야 로그인된다.
      cases.push(insideCase('로그인 안쪽 로그인(QA 계정)', false, '환경변수 BATTLELINGO_ADMIN_EMAIL / BATTLELINGO_ADMIN_PASSWORD 미설정 — 비공개 환경변수 파일(/workspace/.config/bmn-robot.env)에 설정하세요'));
      cases.push(insideCase('로그인 안쪽 마이페이지·게임 이력', false, 'QA 계정 환경변수 미설정으로 로그인하지 못함'));
      cases.push(insideCase('로그인 안쪽 콘솔 에러 0건', errors.length === 0, errors.slice(0, 2).join(' | ')));
      await ctx.close().catch(() => {});
      return cases;
    }
    let t0 = Date.now();
    await gotoInside(page, `${base}/login`);
    await page.locator('#login-email').waitFor({ state: 'visible', timeout: 30000 });
    await page.locator('#login-email').fill(adminEmail);
    await page.locator('#login-password').fill(adminPw);
    await page.locator('button[type="submit"]').first().click();
    const loggedIn = await page.waitForURL((u) => !u.pathname.endsWith('/login'), { timeout: 30000 }).then(() => true).catch(() => false);
    cases.push(insideCase('로그인 안쪽 로그인(QA 계정)', loggedIn, loggedIn ? `${Date.now() - t0}ms · admin@battlelingo.app` : `로그인 화면을 벗어나지 못함(${new URL(page.url()).pathname})`));

    t0 = Date.now();
    await gotoInside(page, `${base}/mypage`);
    const my = await page.waitForFunction(() => {
      const t = document.body?.innerText || '';
      return /명예 등록증|MY PAGE/.test(t) && /운영진/.test(t) && /최근 경기|게임별 최고 기록/.test(t);
    }, null, { timeout: 30000 }).then(() => true).catch(() => false);
    cases.push(insideCase('로그인 안쪽 마이페이지·게임 이력', my, my ? `${Date.now() - t0}ms · 마이페이지(운영진 · 최근 경기/최고 기록)` : '마이페이지가 로그인 상태로 뜨지 않음'));
  } catch (e) {
    cases.push(insideCase('로그인 안쪽 점검', false, String(e.message || e).slice(0, 140)));
  }
  cases.push(insideCase('로그인 안쪽 콘솔 에러 0건', errors.length === 0, errors.slice(0, 2).join(' | ')));
  await ctx.close().catch(() => {});
  return cases;
}

/* ── 실행 ─────────────────────────────────────────────────── */
const only = process.argv.slice(2).filter((a) => SITES[a]);
const targets = only.length ? only : Object.keys(SITES);
const browser = await chromium.launch({ executablePath: EXEC, args: ['--no-sandbox', '--mute-audio', '--disable-dev-shm-usage'] });

// 4개 사이트를 한 브라우저 안에서 동시에(각자 격리된 컨텍스트) 돌린다 — 300초 안에 끝내기 위해.
// 한 사이트가 예외로 죽어도 다른 사이트 결과는 그대로 남기고, 죽은 사이트만 red 로 기록한다.
const CRASH_RE = /Target page, context or browser has been closed|Target closed|Failed to find context|Browser closed/i;

// 탭·컨텍스트가 한 번 죽어 '플레이 진행' 실패가 난 경우 — 한 번만 새 컨텍스트로 다시 해 본다
function crashedRun(run) {
  return (run?.cases || []).some((c) => c.state === 'fail' && CRASH_RE.test(String(c.detail || '')));
}

async function runSite(id) {
  const cfg = SITES[id];
  const t0 = Date.now();
  try {
    console.log(`\n▶ ${cfg.label} (${id})`);
    let run = await playEscape(browser, id, cfg);
    if (crashedRun(run)) {
      console.log(`   ↻ ${cfg.label} 탭·브라우저가 닫히는 오류 — 한 번 다시 시도`);
      await new Promise((r) => setTimeout(r, 1500));
      run = await playEscape(browser, id, cfg);
    }
    const fails = run.cases.filter((c) => c.state === 'fail');
    const skips = run.cases.filter((c) => c.state === 'skip');
    const state = fails.length ? 'red' : (skips.length ? 'amber' : 'green');
    const site = {
      id,
      label: cfg.label,
      url: cfg.url,
      state,
      ms: run.ms,
      total: run.cases.length,
      passed: run.cases.filter((c) => c.ok).length,
      failed: fails.length,
      skipped: skips.length,
      failures: fails.map((c) => ({ name: c.name, detail: c.detail })),
      cases: run.cases,
    };
    console.log(`\n   → ${cfg.label}: ${state === 'green' ? '🟢 정상' : state === 'amber' ? '🟡 확인 필요' : '🔴 실패'} (${run.cases.length}항목, 실패 ${fails.length})`);
    return site;
  } catch (e) {
    const detail = String(e && e.message ? e.message : e).split('\n')[0].slice(0, 140);
    console.log(`\n   → ${cfg.label}: 🔴 로봇 실행 실패 — ${detail}`);
    return { id, label: cfg.label, url: cfg.url, state: 'red', ms: Date.now() - t0, total: 1, passed: 0, failed: 1, skipped: 0, failures: [{ name: '로봇 실행', detail }], cases: [] };
  }
}
const sites = await Promise.all(targets.map(runSite));
// 브라우저가 이미 죽었으면 close() 가 끝나지 않을 수 있다 — 8초 뒤에는 그냥 넘어간다
await Promise.race([browser.close().catch(() => {}), new Promise((r) => setTimeout(r, 8000))]);

// 사이트별로 따로 돌릴 때(시간이 긴 경우) 기존 결과에 합쳐 쓴다.
let merged = sites;
if (process.env.PLAY_ROBOT_MERGE === '1' && fs.existsSync(OUT)) {
  try {
    const prev = JSON.parse(fs.readFileSync(OUT, 'utf8'));
    const keep = (prev.sites || []).filter((s) => !targets.includes(s.id));
    merged = [...keep, ...sites].sort((a, b) => Object.keys(SITES).indexOf(a.id) - Object.keys(SITES).indexOf(b.id));
  } catch {
    merged = sites;
  }
}
const total = merged.reduce((a, s) => a + s.total, 0);
const failed = merged.reduce((a, s) => a + s.failed, 0);
const payload = {
  checked_at: nowKst(),
  checked_at_label: new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(5, 16).replace('T', ' '),
  total,
  sites_total: merged.length,
  failed,
  red: merged.filter((s) => s.state === 'red').length,
  amber: merged.filter((s) => s.state === 'amber').length,
  green: merged.filter((s) => s.state === 'green').length,
  sites: merged,
  note: '실전 플레이 로봇이 4개 사이트를 실제로 열어 코스 선택 → 시작 → 첫 문 거리·제한시간 확인 → 이동 → 문제 풀이 → 오답 1.5초 잠금 → 새로고침 → QA/데모 계정 로그인 안쪽(마이페이지·이력·오답노트·플레이온 포털)까지 해 본 기록입니다. 실패가 1건이라도 있으면 관제탑이 🔴 로 바뀝니다.',
};
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(payload, null, 2) + '\n');
console.log(`\n${failed ? `❌ 실패 ${failed}건` : '✅ 전체 통과'} · 결과 저장 ${OUT}`);
process.exit(failed ? 1 : 0);
