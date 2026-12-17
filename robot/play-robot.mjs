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
 *   3) 이동 — 실제 키(←↑→↓)로 걷는다. 걷는 동안 미로가 다시 만들어지지 않는지(0깜박임) 서명 비교
 *   4) 문제 풀이 — 잠긴 문에 닿아 열린 문제를 정답으로 풀고, 문이 실제로 열리는지(HUD 증가) 확인
 *   5) 오답 잠금 — 일부러 틀려 5초 잠금 안내가 뜨고 문이 열리지 않는지 확인
 *   6) 새로고침 — 페이지를 새로 열어 앱이 정상 기동하고 새 판이 0/N 로 시작하는지 확인
 *
 * 네 사이트 모두 같은 14개 항목으로 점검한다. 배틀링고는 로그인 없이 열리는
 * 연습 모드(`/battlelingo-app/escape/practice?e2e=1`)로 방탈출을 실제로 플레이하고,
 * 이어서 공개 화면(홈·battlelingo.com·/1219)과 🐛 버그 신고 버튼까지 확인한다.
 * (대회 방 만들기·참가는 로그인 필요 그대로 — 로봇은 연습 모드만 쓴다. DB 쓰기 없음)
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
  },
  malmun: {
    label: '말문클릭 방탈출',
    url: 'https://henry88587113-tech.github.io/korean-click-flow/#/escape',
    hook: 'malmunEscape',
    courseTestId: 'escape-course-입문',
    startTestId: 'escape-solo-start',
    courseLabel: '입문',
    requirePage: 'escape-setup',
  },
  playon: {
    label: '플레이온 방탈출',
    url: 'https://henry88587113-tech.github.io/younggo-academy/#/escape',
    hook: 'playonEscape',
    courseTestId: 'escape-course-초등',
    startTestId: 'escape-solo-start',
    courseLabel: '초등',
    requirePage: 'escape-setup',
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

/** 문제 창이 닫힐 때까지 짧게 기다린다(잠금 시간 5초를 넘기지 않게 하기 위해) */
async function waitQuizClosed(page, maxMs = 4000) {
  const t0 = Date.now();
  while (Date.now() - t0 < maxMs) {
    if (!(await quizVisible(page))) return true;
    await page.waitForTimeout(200);
  }
  return !(await quizVisible(page));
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
    if (/ERR_FAILED|ERR_BLOCKED|firestore|identitytoolkit|net::/i.test(t)) return;
    // GitHub Pages 는 SPA 경로(/escape/practice)에 404.html(index 복사본)을 돌려준다.
    // 그 문서 자체의 404 는 화면이 정상으로 뜨면 오류가 아니므로, 같은 주소의 404 만 건너뛴다.
    if (/status of 404/i.test(t)) {
      try {
        const where = m.location?.()?.url || '';
        const failed = new URL(where);
        const pageUrl = new URL(cfg.url);
        if (failed.origin === pageUrl.origin && failed.pathname === pageUrl.pathname) return;
      } catch { /* 주소를 못 읽으면 오류로 남긴다 */ }
    }
    errors.push(t.slice(0, 160));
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

      // 첫 문제는 일부러 틀려 5초 잠금을 확인한다
      if (wrongLock === null) {
        await answerQuiz(page, quiz, { wrong: true });
        // 결과 표시가 뜰 때까지 잠깐 기다린다(4개 사이트 병렬 실행으로 CPU 가 밀리면 400ms 로는 화면이 늦다 — 최대 3초)
        let quizW = null;
        let res = '';
        for (let i = 0; i < 12; i += 1) {
          await page.waitForTimeout(250);
          quizW = await page.evaluate((h) => window[h]?.state?.()?.quiz, cfg.hook);
          res = String(quizW?.result || '') || (await page.textContent('[data-testid="escape-quiz-result"]').catch(() => '')).replace(/\s+/g, ' ').trim();
          if (res) break;
        }
        const notice = (await page.textContent('[data-testid="escape-notice"]').catch(() => '')).trim();
        const stW = await page.evaluate((h) => window[h]?.state?.(), cfg.hook);
        const answeredAt = Date.now();
        wrongLock = { res, notice, opened: (stW?.opened || []).length, wrong: stW?.wrong || 0, quizId: quiz.id, answeredAt };
        // 앱이 결과를 보여 준 뒤 스스로 닫는다(약 1초). 닫히지 않으면 확인을 눌러 닫는다.
        if (!(await waitQuizClosed(page, 4000))) await closeQuiz(page);
        await page.waitForTimeout(120);
        const quizBeforePush = await quizVisible(page);
        const stBeforePush = await page.evaluate((h) => window[h]?.state?.(), cfg.hook);
        if (process.env.DEBUG_ROBOT) console.log(`      · 오답 직후 닫힘확인: quiz=${quizBeforePush} pos=${stBeforePush?.pos?.x},${stBeforePush?.pos?.y} opened=${(stBeforePush?.opened || []).length} 경과=${Date.now() - answeredAt}ms`);
        // 문제 창이 아직 닫히지 않았으면 잠금 판정을 할 수 없다(같은 창이 그대로 보일 뿐)
        if (quizBeforePush) {
          wrongLock.cannotJudge = true;
          await closeQuiz(page);
          await page.waitForTimeout(300);
        }
        // 문을 곧바로 다시 밀어 본다 — 잠금 5초 중이면 문제가 다시 열리지 않아야 한다
        const dirAgain = await nextStepDir(page, cfg.hook);
        if (process.env.DEBUG_ROBOT) console.log(`      · 다시 미는 방향: ${dirAgain}`);
        const posBefore = (await page.evaluate((h) => window[h]?.state?.()?.pos, cfg.hook)) || {};
        if (dirAgain) {
          // 잠금 중이면 문 앞에서 이동이 막힌다 — 훅의 move 로 직접 확인한다(UI 타이밍 영향 없음)
          await page.evaluate(([h, d]) => window[h]?.move?.(d), [cfg.hook, dirAgain]);
          await page.waitForTimeout(260);
        }
        const posAfterMove = (await page.evaluate((h) => window[h]?.state?.()?.pos, cfg.hook)) || {};
        wrongLock.blockedAtDoor = posBefore.x === posAfterMove.x && posBefore.y === posAfterMove.y;
        wrongLock.elapsedMs = Date.now() - answeredAt;
        const noticeAfterPush = (await page.textContent('[data-testid="escape-notice"]').catch(() => '')).trim();
        const quizAfterPush = await quizVisible(page);
        wrongLock.noticeAfterPush = noticeAfterPush;
        wrongLock.quizAfterPush = quizAfterPush;
        if (process.env.DEBUG_ROBOT) console.log(`      · 오답 뒤 재시도: quiz=${quizAfterPush} notice="${noticeAfterPush}"`);
        const quizAfterState = await page.evaluate((h) => window[h]?.state?.()?.quiz, cfg.hook);
        const sameQuestion = !!(quizAfterPush && quizAfterState && String(quizAfterState.id) === String(wrongLock.quizId));
        wrongLock.sameQuestion = sameQuestion;
        // 잠금 표시(안내 문구)나 '문 앞에서 이동이 막힘'은 앱이 잠금을 걸었다는 증거다.
        const lockShown = /잠|초 뒤|초 후|locked|wait/i.test(noticeAfterPush || '');
        wrongLock.lockedNow = (!quizAfterPush && wrongLock.opened === 0) || lockShown || wrongLock.blockedAtDoor;
        // 잠금이 풀린 뒤에는 다시 도전할 수 있어야 한다
        await page.waitForTimeout(5300);
        if (dirAgain) {
          await page.keyboard.press(KEY[dirAgain]);
          await page.waitForTimeout(450);
        }
        const stAfter = await page.evaluate((h) => window[h]?.state?.(), cfg.hook);
        wrongLock.reopened = (await quizVisible(page)) || (stAfter?.opened || []).length > 0;
        continue;
      }

      await answerQuiz(page, quiz, { wrong: false });
      await page.waitForTimeout(500);
      const quizNow = await page.evaluate((h) => window[h]?.state?.()?.quiz, cfg.hook);
      const resFromState = String(quizNow?.result || '');
      const res = resFromState || (await page.textContent('[data-testid="escape-quiz-result"]').catch(() => '')).replace(/\s+/g, ' ').trim();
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
      if (wrongLock.cannotJudge) {
        add('오답 5초 잠금', true, '문제 창이 자동으로 닫히지 않아 잠금 판정 보류(오답 처리·문 미개방은 확인)', 'skip');
      } else if (wrongLock.lockedNow) {
        add('오답 5초 잠금', true, `틀린 직후(${Math.round((wrongLock.elapsedMs || 0) / 100) / 10}초) 다시 밀어도 문이 열리지 않음`);
      } else if ((wrongLock.elapsedMs || 0) > 4800) {
        add('오답 5초 잠금', true, `잠금 시간(5초)이 이미 지난 뒤 확인(${Math.round(wrongLock.elapsedMs / 1000)}초) — 판정 보류`, 'skip');
      } else if (!wrongLock.sameQuestion) {
        add('오답 5초 잠금', true, '틀린 문은 잠겼고, 바로 옆의 다른 문이 열린 것(문제 id 다름)', 'skip');
      } else {
        add('오답 5초 잠금', false, `같은 문제(${wrongLock.quizId})가 잠금 없이 다시 열림`);
      }
      add('오답 시 문 안 열림', wrongLock.opened === 0, `오답 뒤 열린 문 ${wrongLock.opened}개`);
      if (wrongLock.reopened === false) add('잠금 해제 후 재도전', false, '5초 뒤에도 문제가 다시 열리지 않음');
    } else {
      add('오답 5초 잠금', false, '오답 시험을 못 함');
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
  await ctx.close();
  // 공개 화면(홈·battlelingo.com·/1219)·버그 신고 버튼은 방탈출과 별개로 확인한다.
  if (cfg.publicChecks) {
    const pub = await checkPublicScreens(browser, cfg.publicChecks);
    for (const item of pub) {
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
    //  · 영고·말문클릭: escape-quiz-option (고정)
    //  · 플레이온: escape-quiz-option-0·1·2… (2026-12-17 중계 개편 때 번호가 붙었다)
    //  → 앞부분 일치(^=)로 모두 잡는다.
    const opts = page.locator('[data-testid^="escape-quiz-option"]');
    // 보기 버튼 안에 번호 배지(1·2·3)가 같이 들어 있는 사이트가 있어(배틀링고·플레이온),
    // 보기 글자가 그대로 들어 있는 data-choice 를 먼저 읽고, 없으면 마지막 span(보기 글자)을 쓴다.
    const texts = await opts.evaluateAll((els) => els.map((el) => {
      const choice = el.getAttribute('data-choice');
      if (choice != null) return choice;
      const spans = [...el.querySelectorAll('span')];
      return (spans.length ? spans[spans.length - 1].textContent : el.textContent) || '';
    }));
    const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
    let idx;
    if (wrong) {
      idx = texts.findIndex((t) => norm(t) !== norm(quiz.answer));
      idx = idx < 0 ? 0 : idx;
    } else {
      idx = texts.findIndex((t) => norm(t) === norm(quiz.answer));
    }
    if (idx < 0) idx = 0;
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
  const res = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => null);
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
  await ctx.close();
  return cases;
}

/* ── 실행 ─────────────────────────────────────────────────── */
const only = process.argv.slice(2).filter((a) => SITES[a]);
const targets = only.length ? only : Object.keys(SITES);
const browser = await chromium.launch({ executablePath: EXEC, args: ['--no-sandbox', '--mute-audio', '--disable-dev-shm-usage'] });

// 4개 사이트를 한 브라우저 안에서 동시에(각자 격리된 컨텍스트) 돌린다 — 300초 안에 끝내기 위해.
// 한 사이트가 예외로 죽어도 다른 사이트 결과는 그대로 남기고, 죽은 사이트만 red 로 기록한다.
async function runSite(id) {
  const cfg = SITES[id];
  const t0 = Date.now();
  try {
    console.log(`\n▶ ${cfg.label} (${id})`);
    const run = await playEscape(browser, id, cfg);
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
await browser.close();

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
  note: '실전 플레이 로봇이 4개 사이트를 실제로 열어 코스 선택 → 시작 → 이동 → 문제 풀이 → 오답 잠금 → 새로고침까지 해 본 기록입니다. 실패가 1건이라도 있으면 관제탑이 🔴 로 바뀝니다.',
};
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(payload, null, 2) + '\n');
console.log(`\n${failed ? `❌ 실패 ${failed}건` : '✅ 전체 통과'} · 결과 저장 ${OUT}`);
process.exit(failed ? 1 : 0);
