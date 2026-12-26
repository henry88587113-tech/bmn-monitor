/**
 * modes-robot.mjs — 매일 1회 실전 모드 점검 (1:1/개인전 · 2:2 · 3:3 + 일반 학습 게임 3종)
 *
 *   A) 배틀링고 방탈출 — 개인전(1:1) · 2:2 팀전 · 3:3 팀전
 *      · 검수 계정(qa-bl-<모드>-<번호>@test.battlelingo.app)으로 로그인 → /escape 에서 '방 만들기' → 모드 선택 → 방 생성
 *        (2026-12-18부터 방탈출 대회/대결은 로그인·회원가입 필수 — 비로그인 게스트는 방을 못 만든다)
 *      · 정원·팀 배정(블루/레드) · 시작 가드(한 팀 비면 시작 막힘) · 정원 초과 입장 차단
 *      · 시작 → 카운트다운 → 게임 화면 · 중계 화면(/broadcast?channel=escape&code=…) 연결
 *      · 만든 테스트 방은 방 문서 + 로비 문서 + 하위 기록을 '반드시' 즉시 삭제하고 삭제 확인까지 한다.
 *        (12/19 본 대회 문서 6b1656b5a577e5fc7dee2f4e 등 서비스 데이터는 읽지도 쓰지도 않는다 —
 *         쓰는 경로는 방금 만든 arenaV5/escape/rooms|results/lobby/<코드> 뿐이다)
 *   B) 일반 학습 게임 1회 실전 풀이 — 영고 빈칸 채우기 / 말문클릭 빈칸 채우기 / 플레이온 공개 체험 GAME-003
 *
 * 결과는 full-qa.json 의 modes 영역에 합쳐 쓴다(qa-questions-robot.mjs 와 같은 파일).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = process.env.FULL_QA_OUT || path.join(HERE, '..', 'full-qa.json');
const PW_MODULE = process.env.PW_MODULE || '/workspace/tools/node_modules/playwright/index.mjs';
const EXEC = process.env.PW_CHROME
  || '/workspace/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell';
const GH = process.env.ROBOT_GH_BASE || 'https://henry88587113-tech.github.io';
const BL = `${GH}/battlelingo-app`;

const pw = await import(PW_MODULE);
const { chromium } = pw.default || pw;

/* ── Firestore(_rt) REST — 공개 웹 키, GitHub 배포판의 실시간 트리 저장소 ── */
const FS_KEY = 'AIzaSyC8pjfIjxip0xc-PY9Dl-HSU4YHv-raXGM';
const FS_PROJECT = 'battlelingo-app-gh';
const FS_BASE = `https://firestore.googleapis.com/v1/projects/${FS_PROJECT}/databases/(default)/documents`;
const enc = (p) => encodeURIComponent(String(p).replace(/^\/+|\/+$/g, ''));
const FORBIDDEN_TOURNAMENT = '6b1656b5a577e5fc7dee2f4e';

/* 2026-12-21 보안 규칙 강화 이후 Firestore 는 로그인 토큰(request.auth != null)이 있어야 읽고 쓸 수 있다
   (토큰 없는 REST 는 403). 앱이 부팅 때 하는 것과 같은 익명 로그인(accounts:signUp) 토큰을 받아
   모든 Firestore REST 요청에 Authorization: Bearer 로 붙인다. 공개 웹 API 키는 Referer 제한이 있어 Referer 도 함께 보낸다. */
let _fsToken = { value: '', at: 0 };
async function fsAuthToken() {
  if (_fsToken.value && Date.now() - _fsToken.at < 45 * 60 * 1000) return _fsToken.value;
  const r = await fetch('https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=' + FS_KEY, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Referer: `${GH}/` },
    body: JSON.stringify({ returnSecureToken: true }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.idToken) throw new Error(`Firebase 익명 로그인 실패: ${j?.error?.message || r.status}`);
  _fsToken = { value: j.idToken, at: Date.now() };
  return _fsToken.value;
}
async function fsFetch(url, opts = {}) {
  const token = await fsAuthToken();
  return fetch(url, { ...opts, headers: { ...(opts.headers || {}), Authorization: `Bearer ${token}` } });
}

function fromFs(field) {
  if (!field) return null;
  if (field.stringValue !== undefined) return field.stringValue;
  if (field.integerValue !== undefined) return Number(field.integerValue);
  if (field.doubleValue !== undefined) return Number(field.doubleValue);
  if (field.booleanValue !== undefined) return field.booleanValue;
  if (field.nullValue !== undefined) return null;
  if (field.mapValue) return Object.fromEntries(Object.entries(field.mapValue.fields || {}).map(([k, v]) => [k, fromFs(v)]));
  if (field.arrayValue) return (field.arrayValue.values || []).map(fromFs);
  return null;
}

/** _rt/{경로} 문서 + 그 하위 문서를 앱과 같은 방식으로 합쳐 읽는다 */
async function rtGetTree(p) {
  const prefix = enc(p);
  const q = {
    structuredQuery: {
      from: [{ collectionId: '_rt' }],
      where: {
        compositeFilter: {
          op: 'AND',
          filters: [
            { fieldFilter: { field: { fieldPath: 'p' }, op: 'GREATER_THAN_OR_EQUAL', value: { stringValue: prefix } } },
            { fieldFilter: { field: { fieldPath: 'p' }, op: 'LESS_THAN_OR_EQUAL', value: { stringValue: `${prefix}\uf8ff` } } },
          ],
        },
      },
      limit: 2000,
    },
  };
  let r;
  try { r = await fsFetch(`${FS_BASE}:runQuery?key=${FS_KEY}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(q) }); } catch { return null; }
  if (!r.ok) return null;
  const rows = await r.json().catch(() => []);
  if (!Array.isArray(rows)) return null;
  const normPath = String(p).replace(/^\/+|\/+$/g, '');
  let own = null;
  const tree = {};
  for (const row of rows) {
    const doc = row.document;
    if (!doc) continue;
    const data = doc.fields || {};
    const rel = String(fromFs(data.path) || '').slice(normPath.length).replace(/^\//, '');
    const val = fromFs(data.v);
    if (!rel) { own = val; continue; }
    const parts = rel.split('/');
    let node = tree;
    for (let i = 0; i < parts.length - 1; i += 1) {
      if (node[parts[i]] == null || typeof node[parts[i]] !== 'object') node[parts[i]] = {};
      node = node[parts[i]];
    }
    if (val == null) delete node[parts[parts.length - 1]];
    else node[parts[parts.length - 1]] = val;
  }
  if (own && typeof own === 'object' && !Array.isArray(own)) return { ...own, ...tree };
  if (own !== null && Object.keys(tree).length === 0) return own;
  if (Object.keys(tree).length === 0) return own;
  if (own === null) return tree;
  return tree;
}

async function rtDocsUnder(p) {
  const prefix = enc(p);
  const q = {
    structuredQuery: {
      from: [{ collectionId: '_rt' }],
      where: {
        compositeFilter: {
          op: 'AND',
          filters: [
            { fieldFilter: { field: { fieldPath: 'p' }, op: 'GREATER_THAN_OR_EQUAL', value: { stringValue: prefix } } },
            { fieldFilter: { field: { fieldPath: 'p' }, op: 'LESS_THAN_OR_EQUAL', value: { stringValue: `${prefix}\uf8ff` } } },
          ],
        },
      },
      limit: 3000,
    },
  };
  let r;
  try { r = await fsFetch(`${FS_BASE}:runQuery?key=${FS_KEY}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(q) }); } catch { return []; }
  if (!r.ok) return [];
  const rows = await r.json().catch(() => []);
  return Array.isArray(rows) ? rows.map((row) => row.document).filter(Boolean) : [];
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 방금 만든 테스트 방만 지운다 — 경로를 두 개로 고정하고 대회 ID·다른 방은 절대 건드리지 않는다. */
async function deleteTestRoom(code) {
  const c = String(code || '').toUpperCase();
  if (!/^[A-Z0-9]{4,8}$/.test(c) || c === FORBIDDEN_TOURNAMENT) return { ok: false, reason: `삭제 거부된 코드(${code})` };
  const roots = [`arenaV5/escape/rooms/${c}`, `arenaV5/escape/lobby/${c}`];
  let deleted = 0;
  let failed = 0;
  for (const root of roots) {
    const docs = await rtDocsUnder(root);
    for (const doc of docs) {
      const r = await fsFetch(`https://firestore.googleapis.com/v1/${doc.name}?key=${FS_KEY}`, { method: 'DELETE' }).catch(() => null);
      if (r && (r.ok || r.status === 404)) deleted += 1; else failed += 1;
    }
  }
  await sleep(250);
  const left = [];
  for (const root of roots) left.push(...(await rtDocsUnder(root)));
  return { ok: failed === 0 && left.length === 0, deleted, failed, left: left.length };
}

/** 만들다 만 테스트 방(같은 실행 표시가 붙은 로비)이 남았으면 같이 정리 — 이 모드 표시가 붙은 방만 */
async function cleanupOrphanTestRooms(marker) {
  try {
    const docs = await rtDocsUnder('arenaV5/escape/lobby');
    const codes = [];
    for (const doc of docs) {
      const v = fromFs(doc.fields?.v);
      const title = String(v?.title || '');
      if (title.includes(`QA 자동검수 ${marker}`)) codes.push(v?.code || String(doc.fields?.path?.stringValue || '').split('/').pop());
    }
    for (const code of codes) await deleteTestRoom(code);
    return codes.length;
  } catch { return 0; }
}

/* ── 공통 ───────────────────────────────────────────────────── */
function nowKst() {
  const d = new Date(Date.now() + 9 * 3600 * 1000);
  return d.toISOString().replace('Z', '+09:00');
}
function nowLabel() {
  const d = new Date(Date.now() + 9 * 3600 * 1000);
  return d.toISOString().slice(5, 16).replace('T', ' ');
}
async function waitUntil(fn, timeoutMs = 8000, stepMs = 250) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try { const v = await fn(); if (v) return v; } catch { /* 다음 폴링 */ }
    await sleep(stepMs);
  }
  return null;
}

function makeCases() {
  const cases = [];
  const add = (name, ok, detail = '', state) => {
    cases.push({ name, ok: !!ok, detail: String(detail || ''), state: state || (ok ? 'pass' : 'fail') });
    console.log(`   ${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  };
  return { cases, add };
}

async function newPage(browser, opts = {}) {
  const ctx = await browser.newContext({
    viewport: opts.viewport || { width: 1100, height: 850 },
    locale: 'ko-KR', timezoneId: 'Asia/Seoul',
    ...(opts.ctx || {}),
  });
  ctx.setDefaultTimeout(15000);
  ctx.setDefaultNavigationTimeout(60000);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const t = m.text();
    const loc = (m.location && m.location().url) || '';
    // Firebase Auth(identitytoolkit — 익명 로그인·이메일 로그인)와 Firestore 실시간 채널에서
    // 나는 로그인 과정 오류는 소음으로 본다.
    if (/identitytoolkit|firestore\.googleapis|ERR_FAILED|ERR_BLOCKED|net::|status of 404|favicon|manifest/i.test(`${t} ${loc}`)) return;
    errors.push(t.slice(0, 160));
  });
  return { ctx, page, errors };
}

/* ── 검수(로봇) 계정 — 2026-12-18: 방탈출 대회/대결은 로그인·회원가입 필수 ──
   비로그인(게스트)으로는 방을 만들거나 초대 링크로 들어갈 수 없다.
   모드마다 호스트 1 + 참가자 N + 정원초과 확인용 1개를 따로 쓴다.
   계정은 robot/seed-qa-accounts.mjs 가 Firebase Authentication(이메일/비밀번호) + User 문서로 만들어 둔다
   (2026-12-21 부터 앱 로그인은 Firebase Auth 이메일/비밀번호 경로이고, 옛 _Auth 문서는 보안 규칙으로 막혔다).
   비밀번호는 환경변수 QA_PASSWORD 로만 받는다 — 비공개 환경변수 파일(run-robot.sh 가 읽는 /workspace/.config/bmn-robot.env)에 둔다.
   이메일 끝이 @test.battlelingo.app 이면 1기기 1계정 제한(deviceGuard) 예외다. */
const QA_PASSWORD = process.env.QA_PASSWORD || '';
const qaEmail = (key, n) => `qa-bl-${key}-${n}@test.battlelingo.app`;

/** 로그인 화면에서 검수 계정으로 로그인한다. 성공하면 true.
 *  로그인 뒤에는 about:blank 로 내려 둔다 — 무거운 홈 화면을 열어 둔 채로 다른 로그인·방 화면을 기다리면
 *  4코어 작업 환경에서 페이지가 늦게 떠 시간 초과가 난다. */
async function loginQa(page, email) {
  // 12/24 06:00 로봇에서 1:1·3:3 호스트 로그인이 간헐적으로 '화면 이동 없음'으로 실패했다(같은 코드로 재실행하면 통과).
  // 실패하면 오류 문구를 남기고 로그인 화면을 새로 열어 한 번 더 시도한다.
  for (let round = 1; round <= 2; round += 1) {
    let form = false;
    for (let attempt = 1; attempt <= 2 && !form; attempt += 1) {
      await page.goto(`${BL}/login`, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
      form = await page.locator('#login-email').waitFor({ state: 'visible', timeout: attempt === 1 ? 20000 : 25000 }).then(() => true).catch(() => false);
    }
    if (!form) {
      console.log(`   [loginQa] ${email} — 로그인 폼이 뜨지 않음 (${page.url()})${round === 1 ? ' — 한 번 더 시도' : ''}`);
      continue;
    }
    await page.locator('#login-email').fill(email);
    await page.locator('#login-password').fill(QA_PASSWORD);
    await page.locator('button[type="submit"]').first().click({ timeout: 8000 }).catch(() => {});
    const ok = await page.waitForURL((u) => !u.pathname.endsWith('/login'), { timeout: 30000 }).then(() => true).catch(() => false);
    if (ok) {
      await page.goto('about:blank').catch(() => {});
      return true;
    }
    const errText = (await page.locator('form, body').first().innerText().catch(() => '') || '').replace(/\s+/g, ' ').trim().slice(0, 120);
    console.log(`   [loginQa] ${email} — 로그인 후 화면 이동 없음 (${page.url()})${round === 1 ? ' — 한 번 더 시도' : ''}${errText ? ` · ${errText}` : ''}`);
    await sleep(800);
  }
  return false;
}

/* ── A) 배틀링고 방탈출 실전 방 모드 ─────────────────────────── */
async function testEscapeRoomMode(browser, cfg, stamp) {
  const t0 = Date.now();
  const { cases, add } = makeCases();
  const contexts = [];
  let code = '';
  let cleaned = false;
  let cleanupDetail = '';
  let joinerErrors = [];
  let overErrors = [];
  const marker = `${stamp} ${cfg.key}`;
  const title = `QA 자동검수 ${marker}`;
  const roomPath = () => `arenaV5/escape/rooms/${code}`;
  const hostEmail = qaEmail(cfg.key, 1);
  const joinerEmails = Array.from({ length: cfg.joiners }, (_, i) => qaEmail(cfg.key, i + 2));
  const overflowEmail = qaEmail(cfg.key, cfg.joiners + 2);

  try {
    /* 0) 방장 로그인 — 비로그인(게스트)은 방을 못 만든다(2026-12-18 로그인 필수).
       로그인 페이지는 한 번에 한 장씩(모드당) 띄운다 — 4코어 환경에서 여러 장을 동시에 열면
       첫 화면이 20초 안에 안 떠 로그인이 실패한다. 참가자·정원초과 계정도 필요할 때 하나씩 로그인한다. */
    if (!QA_PASSWORD) {
      add('로그인(검수 계정)', false, '환경변수 QA_PASSWORD 미설정 — 비공개 환경변수 파일(/workspace/.config/bmn-robot.env)에 QA_PASSWORD 를 넣어 주세요');
      throw new Error('qa password env missing');
    }
    const host = await newPage(browser, { viewport: { width: 1200, height: 900 } });
    contexts.push(host.ctx);
    const hp = host.page;
    const loginRes = [await loginQa(hp, hostEmail)];
    if (!loginRes[0]) {
      add('로그인(검수 계정)', false, `호스트 ${hostEmail} 로그인 실패`);
      throw new Error('qa login failed');
    }

    /* 1) 방 만들기 (로그인한 방장 계정) */
    let opened = false;
    for (let attempt = 1; attempt <= 2 && !opened; attempt += 1) {
      await hp.goto(`${BL}/escape`, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
      opened = await hp.getByRole('button', { name: /방 만들기/ }).first().waitFor({ timeout: 25000 }).then(() => true).catch(() => false);
      if (!opened && attempt === 1) await sleep(800);
    }
    add('방탈출 입구 화면 열림', opened, opened ? `${Date.now() - t0}ms` : '방 만들기 버튼이 뜨지 않음');
    if (!opened) throw new Error('escape index screen missing');

    await hp.getByRole('button', { name: /방 만들기/ }).first().click({ timeout: 8000 });
    const modeBtn = hp.locator(`[data-testid="escape-teammode-${cfg.testId}"]`);
    await modeBtn.waitFor({ state: 'visible', timeout: 8000 });
    await modeBtn.click();
    await sleep(250);
    const nameInput = hp.locator('input[placeholder*="방탈출"]').first();
    if (await nameInput.count()) await nameInput.fill(title);
    await hp.getByRole('button', { name: /방 만들고 대기실 열기/ }).first().click({ timeout: 8000 });
    const gotUrl = await waitUntil(() => /escape\/room\/[A-Z0-9]{4,8}/.test(hp.url()), 20000, 300);
    code = (hp.url().match(/escape\/room\/([A-Z0-9]{4,8})/) || [])[1] || '';
    add('방 만들기·대기실 입장', Boolean(gotUrl && code), code ? `방 코드 ${code}` : '대기실 주소로 이동하지 못함');
    if (!code) throw new Error('room code missing');

    /* 2) 방 기록(방 + 하위 문서 합침) 확인 — 방장 자동 입장까지 */
    const tree1 = await waitUntil(async () => {
      const r = await rtGetTree(roomPath());
      return r && r.code && Object.keys(r.players || {}).length >= 1 ? r : null;
    }, 12000, 400);
    const room1 = tree1 || (await rtGetTree(roomPath())) || {};
    const modeOk = room1.teamMode === cfg.teamMode
      && Number(room1.teamSize || 0) === cfg.teamSize
      && Number(room1.maxPlayers) === cfg.maxPlayers;
    add('모드·정원 설정', modeOk, `teamMode=${room1.teamMode} teamSize=${room1.teamSize} maxPlayers=${room1.maxPlayers} (기대 ${cfg.teamMode}/${cfg.teamSize}/${cfg.maxPlayers})`);
    add('25문항 구성', (room1.questionSet || []).length === 25, `문항 ${(room1.questionSet || []).length}개`);

    const capText = await waitUntil(async () => {
      const t = (await hp.locator('[data-testid="escape-room-capacity"]').innerText().catch(() => '')).trim();
      return /^[1-9]\d*\/\d+명$/.test(t) ? t : null;
    }, 6000, 250) || (await hp.locator('[data-testid="escape-room-capacity"]').innerText().catch(() => '')).trim();
    add('대기실 화면 표시', /\d+\/\d+명/.test(capText), `정원 표시 "${capText}"`);

    /* 3) 시작 가드 — 팀전은 한 팀에 선수가 없으면 시작 버튼이 막혀야 한다 */
    if (cfg.teamSize > 0) {
      const blockedText = await waitUntil(async () => {
        const t = await hp.locator('[data-testid="escape-start-blocked"]').innerText().catch(() => '');
        return /팀에 선수가 없/.test(t) ? t.trim() : null;
      }, 8000, 300);
      const startDisabled = await hp.locator('[data-testid="escape-start-cta"]').isDisabled().catch(() => false);
      add('시작 가드(한 팀 빈 상태)', Boolean(blockedText) && startDisabled, blockedText ? `차단됨 — ${blockedText.slice(0, 60)}` : '한 팀이 비었는데도 시작이 열려 있음');
    }

    /* 4) 참가자 입장 — 한 명씩 차례로(팀 배정이 겹치지 않게). 한 사람씩 [로그인 → 초대 링크 입장 → 탭 닫기]. */
    let joinedAll = true;
    for (let i = 1; i <= cfg.joiners; i += 1) {
      const j = await newPage(browser, { viewport: { width: 900, height: 750 } });
      contexts.push(j.ctx);
      const jp = j.page;
      const okLogin = await loginQa(jp, joinerEmails[i - 1]);
      loginRes.push(okLogin);
      if (!okLogin) {
        joinedAll = false;
        add(`참가자 ${i} 로그인`, false, joinerEmails[i - 1]);
        break;
      }
      await jp.goto(`${BL}/escape/room/${code}`, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
      const expected = 1 + i;
      const okJoin = await waitUntil(async () => {
        const r = await rtGetTree(roomPath());
        return r && Object.keys(r.players || {}).length >= expected;
      }, 20000, 300);
      joinerErrors.push(...j.errors);
      // 입장을 Firestore 로 확인했으면 그 탭은 닫아 둔다 — 다음 참가자·방 화면이 빠르게 뜨게(메모리·CPU 절약)
      try { await j.ctx.close(); } catch { /* 무시 */ }
      if (!okJoin) {
        joinedAll = false;
        add(`참가자 ${i} 입장`,
          false, `기대 ${expected}명 · 실제 ${Object.keys((await rtGetTree(roomPath()))?.players || {}).length}명`);
        break;
      }
    }
    const room2 = (await rtGetTree(roomPath())) || {};
    const players = room2.players || {};
    const names = Object.values(players).map((p) => p && p.name).filter(Boolean);
    if (joinedAll) {
      add('참가자 입장', Object.keys(players).length === 1 + cfg.joiners, `${Object.keys(players).length}명 (${names.join(', ')})`);
    }
    if (cfg.teamSize > 0) {
      const counts = { blue: 0, red: 0 };
      Object.values(players).forEach((p) => { const t = p && p.team; if (t === 'blue' || t === 'red') counts[t] += 1; });
      add('팀 분배', counts.blue === cfg.teamSize && counts.red === cfg.teamSize, `블루 ${counts.blue}/${cfg.teamSize} · 레드 ${counts.red}/${cfg.teamSize}`);

      /* 5) 정원 초과 입장 차단 — 정원 밖 검수 계정으로 초대 링크에 들어가면 막힌다 */
      const over = await newPage(browser, { viewport: { width: 900, height: 750 } });
      contexts.push(over.ctx);
      const op = over.page;
      const overLogin = await loginQa(op, overflowEmail);
      loginRes.push(overLogin);
      await op.goto(`${BL}/escape/room/${code}`, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
      const overflowMsg = await waitUntil(async () => {
        const t = (await op.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ');
        const m = t.match(/[^\s.]{0,20}가득[^.]{0,40}/);
        return m ? m[0] : null;
      }, 15000, 400);
      const afterOver = Object.keys((await rtGetTree(roomPath()))?.players || {}).length;
      add('정원 초과 입장 차단', Boolean(overflowMsg) && afterOver === cfg.maxPlayers, overflowMsg ? `"${overflowMsg.slice(0, 50)}" · 인원 ${afterOver}/${cfg.maxPlayers}` : `초과 입장 차단 안내가 없음(인원 ${afterOver})`);
      overErrors = over.errors;
      try { await over.ctx.close(); } catch { /* 무시 */ }
    } else {
      const teamless = Object.values(players).every((p) => !p || p.team === '' || p.team == null);
      add('개인전(팀 없음)', teamless && Object.keys(players).length === 1 + cfg.joiners, `${Object.keys(players).length}명 · 팀 배정 없음`);
    }
    // 로그인 결과 — 호스트 + 참가자 + (팀전이면) 정원초과 계정
    add('로그인(검수 계정)', loginRes.every(Boolean), loginRes.every(Boolean)
      ? `호스트 ${hostEmail} · 참가자 ${cfg.joiners}명${cfg.teamSize > 0 ? ' · 정원초과 1명' : ''}`
      : `로그인 실패 ${loginRes.filter((x) => !x).length}/${loginRes.length}건`);

    /* 6) 시작 → 카운트다운 → 게임 화면 */
    const startReady = await waitUntil(async () => {
      const dis = await hp.locator('[data-testid="escape-start-cta"]').isDisabled().catch(() => true);
      return dis ? null : true;
    }, 8000, 300);
    add('시작 버튼 활성', Boolean(startReady), startReady ? '모든 참가자 입장 후 시작 가능' : '시작 버튼이 열리지 않음');
    if (!startReady) throw new Error('start button stayed disabled');
    await hp.locator('[data-testid="escape-start-cta"]').click({ timeout: 6000 });
    const started = await waitUntil(async () => {
      const r = await rtGetTree(roomPath());
      return r && r.startedAt > 0 && (r.status === 'countdown' || r.status === 'live') ? r : null;
    }, 6000, 250);
    add('시작 신호(카운트다운)', Boolean(started), started ? `status=${started.status} · 출발 ${Math.round((started.startedAt - Date.now()) / 100) / 10}초 후` : '시작 상태로 바뀌지 않음');
    const live = await waitUntil(async () => {
      const r = await rtGetTree(roomPath());
      return r && r.status === 'live' ? r : null;
    }, 9000, 300);
    const playVisible = await hp.locator('[data-testid="escape-play"]').first().waitFor({ state: 'visible', timeout: 8000 }).then(() => true).catch(() => false);
    add('게임 화면(출발)', Boolean(live) && playVisible, `status=${live ? live.status : '?'} · 게임 화면 ${playVisible ? '표시됨' : '없음'}`);

    /* 7) 중계 화면 연결 */
    const cast = await newPage(browser, { viewport: { width: 1280, height: 800 } });
    contexts.push(cast.ctx);
    const cp = cast.page;
    await cp.goto(`${BL}/broadcast?channel=escape&code=${code}`, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
    const castOk = await waitUntil(async () => {
      const t = (await cp.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ');
      return t.includes(code) && (t.includes(title) || /ESCAPE CHAMPIONSHIP|25 DOORS|미로 탐색|달리는 중/i.test(t)) ? t : null;
    }, 15000, 500);
    add('중계 화면 연결', Boolean(castOk), castOk ? `중계 화면에 방 ${code}·선수 표시` : '중계 화면에 이 방이 뜨지 않음');
    const allErrors = [...host.errors, ...joinerErrors, ...overErrors, ...cast.errors];
    add('페이지 오류 0건', allErrors.length === 0, allErrors.slice(0, 2).join(' | '));
  } catch (e) {
    if (!cases.some((c) => c.state === 'fail')) add('모드 점검 진행', false, String(e && e.message ? e.message : e).slice(0, 140));
  } finally {
    for (const c of contexts) { try { await c.close(); } catch { /* 무시 */ } }
    if (code) {
      const del = await deleteTestRoom(code);
      cleaned = del.ok;
      cleanupDetail = `방 ${code} · 문서 ${del.deleted}개 삭제${del.left ? ` · 남음 ${del.left}개` : ''}`;
    } else {
      const orphans = await cleanupOrphanTestRooms(marker);
      cleaned = orphans >= 0;
      cleanupDetail = orphans ? `만들다 만 테스트 방 ${orphans}개 정리` : '만들어진 방 없음';
    }
    add('테스트 방 즉시 삭제', cleaned, cleanupDetail);
  }
  const fails = cases.filter((c) => c.state === 'fail');
  return {
    id: cfg.id, label: cfg.label, kind: 'escape-mode', code, cleaned,
    state: fails.length ? 'red' : 'green', ms: Date.now() - t0,
    total: cases.length, passed: cases.filter((c) => c.ok).length, failed: fails.length,
    failures: fails.map((c) => ({ name: c.name, detail: c.detail })), cases,
  };
}

/* ── B) 일반 학습 게임 1회 실전 풀이 ─────────────────────────── */
/* 12/16 밤 A/B/C 테마·GameRunner 전면 교체로 학습 게임 화면의 보기·피드백·다음 버튼이
   클래스 이름 대신 data-testid 로 바뀌었다. 새 화면(data-testid)을 먼저 찾고 옛 화면(클래스 이름)도
   함께 지원한다 — 실제 사람이 보는 화면 그대로 클릭해 검사한다.
   사이트가 실제로 안 눌리는 경우에는 로봇을 풀지 않고 사이트를 고친다. */
const YG_STAGE = '[data-testid="fillblank-stage"], .game-stage';
const YG_OPTIONS = ['[data-testid^="fillblank-option-"]', 'button.gopt', 'button.rounded-2xl.p-5'];
const MC_STAGE = '.game-stage';
const MC_OPTIONS = ['button.min-h-\\[56px\\]', 'button.gopt'];
const PA_OPTIONS = '[data-testid^="game-option-"]';

/** 진행률 표기("1 / 10", "Q1 / 10") 파싱 */
function parseProgress(text) {
  const t = String(text || '').replace(/\s+/g, ' ');
  const m = t.match(/Q?\s*(\d+)\s*\/\s*(\d+)/);
  if (!m) return null;
  const n = Number(m[1]);
  const total = Number(m[2]);
  if (!total || n < 1 || n > total) return null;
  return { n, total, label: `${n} / ${total}` };
}

/** 보기 버튼이 실제로 그려질 때까지 기다린다(첫 로딩이 느리면 새로고침 1회 후 다시 — 사람도 그럴 땐 새로고침한다) */
async function waitOptions(page, selectors, timeoutMs = 30000) {
  const probe = async () => {
    for (const sel of selectors) {
      const n = await page.locator(sel).count().catch(() => 0);
      if (n >= 2) return { sel, n };
    }
    return null;
  };
  let hit = await waitUntil(probe, timeoutMs, 400);
  if (!hit) {
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
    hit = await waitUntil(probe, timeoutMs, 400);
  }
  return hit;
}

/**
 * 2026-12-26 🎮 새 인터랙티브 튜토리얼 오버레이 대응 (영고·말문클릭·플레이온 공통 GameTutorialOverlay).
 *
 * 12-26 새벽 배포로 게임 화면을 처음 열면 어두운 백드롭 + 노란 스포트라이트 + [건너뛰기 ›] 튜토리얼이 뜬다.
 * 오버레이가 보기 버튼을 덮어 로봇 클릭이 막히므로, 실제 사용자처럼 data-testid="tutorial-skip"
 * ([건너뛰기 ›]) 버튼을 직접 클릭해 닫고, 오버레이가 실제로 사라졌는지 확인한다.
 * (숨김 처리·강제 클릭(force) 같은 우회 없이 사람이 누르는 그 버튼을 누른다)
 */
async function dismissTutorial(page, { waitMs = 6000 } = {}) {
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
  return { seen: true, closed, skipText, text, detail };
}

/** 튜토리얼 닫기 결과를 검사 항목으로 남긴다 — 떴으면 [건너뛰기] 클릭 후 닫힘까지, 안 떴으면 '팝업 없음' 통과 */
function addTutorialCase(add, tut) {
  if (!tut.seen) { add('튜토리얼 닫기(건너뛰기)', true, '튜토리얼 팝업 없음(이미 본 상태·자동 표시 꺼짐)'); return; }
  add('튜토리얼 닫기(건너뛰기)', tut.closed, tut.detail);
}

/** 게임창(없으면 본문) 글자 — 진행률·피드백 판정에 쓴다 */
async function stageText(page, selectors) {
  for (const sel of selectors) {
    const el = page.locator(sel).first();
    if (await el.count().catch(() => 0)) {
      const t = await el.innerText().catch(() => '');
      if (t && t.trim()) return t;
    }
  }
  return (await page.locator('body').innerText().catch(() => '')) || '';
}

/** 실패했을 때 원인을 빨리 알 수 있게 화면 구조를 짧게 남긴다 */
async function domHint(page, rootSel) {
  return page.evaluate((sel) => {
    const root = sel ? document.querySelector(sel) : document.body;
    if (!root) return 'root 없음';
    const bs = [...root.querySelectorAll('button')].slice(0, 12).map((b) => {
      const id = b.getAttribute('data-testid');
      const cls = (b.className || '').toString().split(/\s+/).slice(0, 3).join('.');
      return `${id ? `[${id}]` : ''}${cls}`.slice(0, 46);
    }).filter(Boolean);
    return `버튼 ${root.querySelectorAll('button').length}개: ${bs.join(' / ')}`.slice(0, 240);
  }, rootSel).catch(() => '');
}

async function testYounggoGame(browser) {
  const t0 = Date.now();
  const { cases, add } = makeCases();
  const { ctx, page, errors } = await newPage(browser);
  try {
    await page.goto(`${GH}/speak-young-go/#/game/fill-blank?level=beginner&mode=study`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.evaluate(() => { try { localStorage.setItem('younggo_lang', 'ko'); } catch { /* 무시 */ } }).catch(() => {});
    const opts = await waitOptions(page, YG_OPTIONS);
    const p0 = opts ? parseProgress(await stageText(page, [YG_STAGE])) : null;
    add('영고 빈칸 채우기 화면', Boolean(opts) && Boolean(p0), opts ? `보기 ${opts.n}개 · 진행 ${p0 ? p0.label : '?'}` : `보기 버튼이 뜨지 않음 — ${await domHint(page, '.game-stage')}`);
    if (!opts) throw new Error('younggo game options missing');
    // 2026-12-26 🎮 첫 방문 튜토리얼 오버레이가 보기 버튼을 덮는다 — 실제 [건너뛰기] 버튼을 눌러 닫는다
    const tut = await dismissTutorial(page);
    addTutorialCase(add, tut);
    if (tut.seen && !tut.closed) throw new Error(`tutorial overlay did not close — ${tut.detail}`);
    await page.locator(opts.sel).first().click({ timeout: 6000 });
    const feedback = await waitUntil(async () => {
      const banner = (await page.locator('[data-testid="game-feedback"]').first().innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
      if (/정답|아쉬워요|오답/.test(banner)) return banner;
      // 옛 화면은 보기 버튼 색/상태로 판정
      const cls = await page.evaluate(() => [...document.querySelectorAll('[data-testid^="fillblank-option-"], button.gopt, button.rounded-2xl.p-5')].map((b) => `${b.getAttribute('data-state') || ''} ${b.className || ''}`).join(' '));
      return /correct|wrong|bg-green-50|bg-red-50|border-green-500|border-red-400/.test(cls) ? '보기 색/상태 표시' : null;
    }, 3000, 200);
    add('정답/오답 피드백 표시', Boolean(feedback), feedback ? `선택 후 피드백: ${feedback.slice(0, 48)}` : `선택 후 피드백 없음 — ${await domHint(page, '.game-stage')}`);
    const advanced = await waitUntil(async () => {
      const p = parseProgress(await stageText(page, [YG_STAGE]));
      return p && p0 && p.n > p0.n ? p.label : null;
    }, 5000, 300);
    add('다음 문제 진행', Boolean(advanced), advanced ? `${p0 ? p0.label : '1 / 10'} → ${advanced}` : '풀이 후 다음 문제로 넘어가지 않음');
    add('콘솔 오류 0건', errors.length === 0, errors.slice(0, 2).join(' | '));
  } catch (e) {
    if (!cases.some((c) => c.state === 'fail')) add('영고 게임 풀이', false, String(e && e.message ? e.message : e).slice(0, 140));
  } finally { await ctx.close().catch(() => {}); }
  const fails = cases.filter((c) => c.state === 'fail');
  return { id: 'yg-game', label: '영고 일반 학습 게임(빈칸 채우기)', kind: 'game', state: fails.length ? 'red' : 'green', ms: Date.now() - t0, total: cases.length, passed: cases.filter((c) => c.ok).length, failed: fails.length, failures: fails.map((c) => ({ name: c.name, detail: c.detail })), cases };
}

async function testMalmunGame(browser) {
  const t0 = Date.now();
  const { cases, add } = makeCases();
  const { ctx, page, errors } = await newPage(browser);
  try {
    await page.goto(`${GH}/korean-click-flow/#/games/fill-blank/beginner`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    const opts = await waitOptions(page, MC_OPTIONS);
    const p0 = opts ? parseProgress(await stageText(page, [MC_STAGE])) : null;
    add('말문클릭 빈칸 채우기 화면', Boolean(opts) && Boolean(p0), opts ? `보기 ${opts.n}개 · 진행 ${p0 ? p0.label : '?'}` : `보기 버튼이 뜨지 않음 — ${await domHint(page, '.game-stage')}`);
    if (!opts) throw new Error('malmun game options missing');
    // 2026-12-26 🎮 첫 방문 튜토리얼 오버레이가 보기 버튼을 덮는다 — 실제 [건너뛰기] 버튼을 눌러 닫는다
    const tut = await dismissTutorial(page);
    addTutorialCase(add, tut);
    if (tut.seen && !tut.closed) throw new Error(`tutorial overlay did not close — ${tut.detail}`);
    await page.locator(opts.sel).first().click({ timeout: 6000 });
    const feedback = await waitUntil(async () => {
      const t = (await stageText(page, [MC_STAGE])).replace(/\s+/g, ' ');
      return /정답입니다|정답이에요|틀렸|오답입니다|아쉬워요|정답이 아니/.test(t) ? t : null;
    }, 5000, 300);
    add('정답/오답 피드백 표시', Boolean(feedback), feedback ? (feedback.match(/(정답입니다|정답이에요|틀렸[^\s]*|오답입니다|아쉬워요|정답이 아니[^\s]*)/) || [''])[0] : '채점 응답이 없음');
    // 오답이면 '다음 문제' 버튼을 눌러야 넘어간다(정답은 자동 이동)
    if (feedback && !/정답입니다|정답이에요/.test(feedback)) {
      const nextBtn = page.locator('button:has-text("다음 문제")').first();
      if (await nextBtn.count()) await nextBtn.click({ timeout: 4000 }).catch(() => {});
    }
    const advanced = await waitUntil(async () => {
      const p = parseProgress(await stageText(page, [MC_STAGE]));
      return p && p0 && p.n > p0.n ? p.label : null;
    }, 6000, 350);
    add('다음 문제 진행', Boolean(advanced), advanced ? `${p0 ? p0.label : '1 / 10'} → ${advanced}` : '풀이 후 다음 문제로 넘어가지 않음');
    add('콘솔 오류 0건', errors.length === 0, errors.slice(0, 2).join(' | '));
  } catch (e) {
    if (!cases.some((c) => c.state === 'fail')) add('말문클릭 게임 풀이', false, String(e && e.message ? e.message : e).slice(0, 140));
  } finally { await ctx.close().catch(() => {}); }
  const fails = cases.filter((c) => c.state === 'fail');
  return { id: 'mc-game', label: '말문클릭 일반 학습 게임(빈칸 채우기)', kind: 'game', state: fails.length ? 'red' : 'green', ms: Date.now() - t0, total: cases.length, passed: cases.filter((c) => c.ok).length, failed: fails.length, failures: fails.map((c) => ({ name: c.name, detail: c.detail })), cases };
}

async function testPlayonGame(browser) {
  const t0 = Date.now();
  const { cases, add } = makeCases();
  const { ctx, page, errors } = await newPage(browser, { viewport: { width: 1200, height: 900 } });
  try {
    await page.goto(`${GH}/younggo-academy/#/`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    const card = page.locator('[data-testid="public-demo-card-GAME-003"]').first();
    const toggle = page.locator('[data-testid="public-demo-toggle"]').first();
    // 2026-12-26: 홈 공개 체험은 추천 TOP 3 + '18종 게임 전체 보기' 접기 UI 로 바뀌었다 — GAME-003 은 접힌 15종 안에 있다.
    // 실제 사용자처럼 [18종 게임 전체 보기] 버튼을 눌러 펼친 뒤 카드를 누른다(접힌 채로는 카드가 화면에 없다).
    let cardSeen = await card.waitFor({ state: 'visible', timeout: 25000 }).then(() => true).catch(() => false);
    if (!cardSeen) {
      const tgSeen = await toggle.waitFor({ state: 'visible', timeout: 8000 }).then(() => true).catch(() => false);
      const tgText = tgSeen ? (await toggle.innerText().catch(() => '')).replace(/\s+/g, ' ').trim() : '';
      let expanded = false;
      if (tgSeen) {
        await toggle.scrollIntoViewIfNeeded().catch(() => {});
        await toggle.click({ timeout: 6000 }).catch(() => {});
        expanded = await waitUntil(async () => ((await toggle.getAttribute('aria-expanded')) === 'true') ? true : null, 3000, 150).then(Boolean).catch(() => false);
      }
      cardSeen = expanded && await card.waitFor({ state: 'visible', timeout: 5000 }).then(() => true).catch(() => false);
      add('18종 전체 보기 펼치기', cardSeen, cardSeen
        ? `[${tgText || '18종 게임 전체 보기'}] 클릭 → 펼쳐짐(aria-expanded=true) · GAME-003 카드 보임`
        : `${tgSeen ? `[${tgText || '18종 게임 전체 보기'}] 클릭했지만 펼쳐지지 않음(aria-expanded=${await toggle.getAttribute('aria-expanded').catch(() => '?')})` : '18종 전체 보기 버튼이 보이지 않음'} — GAME-003 카드 없음`);
    } else {
      add('18종 전체 보기 펼치기', true, '접힘 UI 없이 GAME-003 카드가 바로 보임');
    }
    if (cardSeen) { await card.scrollIntoViewIfNeeded().catch(() => {}); await card.click({ timeout: 6000 }).catch(() => {}); }
    const dlg = page.locator('[data-testid="demo-trial-dialog"]').first();
    const dlgSeen = await dlg.waitFor({ state: 'visible', timeout: 8000 }).then(() => true).catch(() => false);
    add('공개 체험 창 열림(GAME-003)', dlgSeen, dlgSeen ? '문법 빈칸 채우기 체험 창' : '체험 창이 열리지 않음');
    if (!dlgSeen) throw new Error('demo dialog missing');
    // 카드를 누르면 autoStart 로 바로 문제가 시작된다 — 선택 화면의 [체험 시작] 버튼은 한 프레임 그려졌다 사라진다.
    // (12-26 15:43 재실행: 6종 병렬로 느릴 때 isVisible 이 그 한 프레임을 잡아 6초 클릭 타임아웃 → 2/3 실패)
    // 바로 문제가 뜨지 않고 [체험 시작] 버튼이 남아 있을 때만 짧게 누른다(사라지는 버튼을 오래 기다리지 않게).
    const startBtn = dlg.locator('[data-testid="demo-start"]').first();
    const startedByItself = await waitUntil(async () => ((await dlg.locator(PA_OPTIONS).count().catch(() => 0)) >= 2 ? true : null), 1500, 150);
    if (!startedByItself && await startBtn.isVisible().catch(() => false)) {
      await startBtn.click({ timeout: 3000 }).catch(() => {});
    }
    // 2026-12-26 🎮 GAME-003 첫 방문 튜토리얼 오버레이 — 실제 [건너뛰기] 버튼을 눌러 닫는다
    const tut = await dismissTutorial(page);
    addTutorialCase(add, tut);
    if (tut.seen && !tut.closed) throw new Error(`tutorial overlay did not close — ${tut.detail}`);
    const dlgText = async () => (await dlg.innerText().catch(() => '')).replace(/\s+/g, ' ');
    const optN = await waitUntil(async () => {
      const n = await dlg.locator(PA_OPTIONS).count().catch(() => 0);
      return n >= 2 ? n : null;
    }, 12000, 250);
    const t1 = optN ? await dlgText() : '';
    const q1 = optN ? parseProgress(t1) : null;
    const q1Tail = q1 ? t1.slice(t1.indexOf(q1.label) + q1.label.length, t1.indexOf(q1.label) + q1.label.length + 50).trim() : '';
    add('첫 문제 표시', Boolean(optN) && Boolean(q1), q1 ? `${q1.label} · 보기 ${optN}개 · ${q1Tail}` : `문제가 나타나지 않음 — ${await domHint(page, '[data-testid="demo-trial-dialog"]')}`);
    if (!optN) throw new Error('demo question options missing');
    const picked = (await dlg.locator(PA_OPTIONS).first().innerText().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, 24);
    await dlg.locator(PA_OPTIONS).first().click({ timeout: 6000 });
    const answered = await waitUntil(async () => {
      const fb = dlg.locator('[data-testid="game-feedback-banner"]').first();
      const t = (await fb.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
      if (/정답|오답/.test(t)) return t;
      const all = await dlgText();
      return /정답|오답/.test(all) ? all : null;
    }, 4000, 200);
    add('정답/오답 피드백 표시', Boolean(answered), answered ? `선택 "${picked}" → ${/오답/.test(answered) ? '오답' : '정답'} 피드백` : `선택 후 피드백이 없음 — ${await domHint(page, '[data-testid="demo-trial-dialog"]')}`);
    const nextBtn = dlg.locator('[data-testid="game-next"]').first();
    const nextClicked = await nextBtn.click({ timeout: 5000 }).then(() => (nextBtn.innerText().catch(() => '') || '')).then((t) => t.replace(/\s+/g, ' ').trim() || '다음 문제').catch(() => null);
    const q2 = await waitUntil(async () => {
      const p = parseProgress(await dlgText());
      return p && q1 && p.n > q1.n ? p.label : null;
    }, 5000, 250);
    add('다음 문제 진행', Boolean(nextClicked) && Boolean(q2), q2 ? `"${nextClicked}" → ${q2}` : '다음 문제로 넘어가지 않음');
    add('콘솔 오류 0건', errors.length === 0, errors.slice(0, 2).join(' | '));
  } catch (e) {
    if (!cases.some((c) => c.state === 'fail')) add('플레이온 게임 풀이', false, String(e && e.message ? e.message : e).slice(0, 140));
  } finally { await ctx.close().catch(() => {}); }
  const fails = cases.filter((c) => c.state === 'fail');
  return { id: 'pa-game', label: '플레이온 일반 학습 게임(공개 체험 GAME-003)', kind: 'game', state: fails.length ? 'red' : 'green', ms: Date.now() - t0, total: cases.length, passed: cases.filter((c) => c.ok).length, failed: fails.length, failures: fails.map((c) => ({ name: c.name, detail: c.detail })), cases };
}

/* ── 실행 ───────────────────────────────────────────────────── */
const ROOM_MODES = [
  { id: 'bl-solo', key: 'solo', testId: 'solo', label: '배틀링고 방탈출 개인전(1:1)', teamMode: 'solo', teamSize: 0, maxPlayers: 8, joiners: 1 },
  { id: 'bl-2v2', key: '2v2', testId: '2v2', label: '배틀링고 방탈출 2:2 팀전', teamMode: 'team2v2', teamSize: 2, maxPlayers: 4, joiners: 3 },
  { id: 'bl-3v3', key: '3v3', testId: '3v3', label: '배틀링고 방탈출 3:3 팀전', teamMode: 'team3v3', teamSize: 3, maxPlayers: 6, joiners: 5 },
];

const onlyArg = process.argv.slice(2);
const runMode = onlyArg.length ? onlyArg : null; // 예: node robot/modes-robot.mjs bl-2v2  (손으로 일부만 돌릴 때)

async function main() {
  const started = Date.now();
  const stamp = `${nowLabel().replace(/[-: ]/g, '')}${Math.floor(Math.random() * 900 + 100)}`;
  const browser = await chromium.launch({ executablePath: EXEC, args: ['--no-sandbox', '--mute-audio', '--disable-dev-shm-usage'] });
  let items = [];
  try {
    // 300초 안에 끝나도록 6종을 동시에 돌린다(방 3개는 서로 다른 방 코드라 겹치지 않는다).
    const jobs = [];
    for (const cfg of ROOM_MODES) {
      if (runMode && !runMode.includes(cfg.id)) continue;
      jobs.push(testEscapeRoomMode(browser, cfg, stamp).then((r) => { console.log(`\n▶ ${cfg.label} → ${r.state === 'green' ? '🟢' : '🔴'} (${r.passed}/${r.total}, ${Math.round(r.ms / 1000)}초)`); return r; }));
    }
    if (!runMode || runMode.includes('yg-game')) {
      jobs.push(testYounggoGame(browser).then((r) => { console.log(`\n▶ 영고 일반 게임 → ${r.state === 'green' ? '🟢' : '🔴'} (${r.passed}/${r.total}, ${Math.round(r.ms / 1000)}초)`); return r; }));
    }
    if (!runMode || runMode.includes('mc-game')) {
      jobs.push(testMalmunGame(browser).then((r) => { console.log(`\n▶ 말문클릭 일반 게임 → ${r.state === 'green' ? '🟢' : '🔴'} (${r.passed}/${r.total}, ${Math.round(r.ms / 1000)}초)`); return r; }));
    }
    if (!runMode || runMode.includes('pa-game')) {
      jobs.push(testPlayonGame(browser).then((r) => { console.log(`\n▶ 플레이온 일반 게임 → ${r.state === 'green' ? '🟢' : '🔴'} (${r.passed}/${r.total}, ${Math.round(r.ms / 1000)}초)`); return r; }));
    }
    const order = ['bl-solo', 'bl-2v2', 'bl-3v3', 'yg-game', 'mc-game', 'pa-game'];
    items = (await Promise.all(jobs)).sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  } finally {
    await browser.close().catch(() => {});
  }

  // 손으로 일부만 돌렸을 때는 기존 full-qa.json 의 modes 를 유지하고 해당 항목만 바꾼다
  let payload = {};
  try { payload = JSON.parse(fs.readFileSync(OUT, 'utf8')); } catch { payload = {}; }
  let merged = items;
  if (runMode && payload.modes && Array.isArray(payload.modes.items)) {
    const byId = new Map(payload.modes.items.map((x) => [x.id, x]));
    for (const it of items) byId.set(it.id, it);
    const order = ['bl-solo', 'bl-2v2', 'bl-3v3', 'yg-game', 'mc-game', 'pa-game'];
    merged = order.map((id) => byId.get(id)).filter(Boolean);
  }
  const red = merged.filter((x) => x.state === 'red').length;
  const amber = merged.filter((x) => x.state === 'amber').length;
  payload.checked_at = nowKst();
  payload.checked_at_label = nowLabel();
  payload.modes = {
    state: red ? 'red' : (amber ? 'amber' : 'green'),
    items_total: merged.length,
    red, amber, green: merged.filter((x) => x.state === 'green').length,
    items: merged,
    ms: Date.now() - started,
    note: '매일 1회 배틀링고 방탈출 1:1/2:2/3:3 실전 방(정원·팀 분배·시작 가드·중계, 테스트 방 즉시 삭제)과 영고·말문클릭·플레이온 일반 학습 게임 1회 풀이 결과입니다.',
  };
  const qState = payload.questions?.state || 'green';
  const mState = payload.modes.state;
  payload.state = qState === 'red' || mState === 'red' ? 'red' : (qState === 'amber' || mState === 'amber' ? 'amber' : 'green');
  payload.red = (payload.questions?.red || 0) + red;
  payload.amber = (payload.questions?.sites || []).filter((x) => x.state === 'amber').length + amber;
  payload.note = '매일 1회 4개 사이트 전 문항 검수 + 방탈출 1:1/2:2/3:3 실전 모드 + 일반 학습 게임 1회 풀이 결과입니다. 실패가 1건이라도 있으면 관제탑이 🔴 로 바뀝니다.';
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(payload, null, 2) + '\n');
  console.log(`\n실전 모드 ${merged.length}종 · 실패 ${red}종 · 저장 ${OUT}`);
  process.exit(red ? 1 : 0);
}

main().catch((e) => {
  console.error('modes-robot 실행 오류:', e);
  process.exit(2);
});
