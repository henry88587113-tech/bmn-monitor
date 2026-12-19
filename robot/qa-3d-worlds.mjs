/**
 * qa-3d-worlds.mjs — 3D 월드 5곳 통합 점검 로봇 (매일 1회)
 *
 *   대상 5곳 (모두 GitHub Pages 정적 배포 · 서버 0원)
 *     1) PLAY ON 3D 통합 허브        — henry88587113-tech/playon-3d
 *     2) 말문클릭 3D 한국어 타운       — henry88587113-tech/malmun-3d-town
 *     3) 영고학원 3D 영어 방탈출       — henry88587113-tech/younggo-3d-escape
 *     4) 한겨레중학교 3D 반탈출        — henry88587113-tech/hangyeore-3d-school
 *     5) 의왕시청소년수련관 3D 체험관   — henry88587113-tech/uyf-3d-center
 *
 *   검사 항목
 *     · 라이브 URL HTTP 상태(200 OK) · 응답 시간(ms) · HTML 안의 manifest 링크
 *     · PWA 설치 가능 여부 — manifest.webmanifest(필수 항목·192/512 아이콘) + sw.js(200·fetch 처리)
 *     · 문제은행 전수 검사 — 공개 저장소의 문제은행 소스를 얇게(sparse) 받아 와서
 *         총 문항 수 · 빈 보기/빈 정답 · 중복(id·문제·보기) · 단일 정답 여부 · 보기 개수 · 해설
 *
 *   결과는 worlds-3d.json 으로 저장한다(play-robot.json · full-qa.json 은 건드리지 않는다).
 *   한 곳이라도 문제가 있으면 그 월드 state = red → 관제탑 '🌐 3D 월드 통합 관리' 카드가 🔴 로 바뀐다.
 *
 *   실행:
 *     node robot/qa-3d-worlds.mjs
 *     WORLDS_3D_OUT=/경로/worlds-3d.json node robot/qa-3d-worlds.mjs
 *
 *   앱 설치(다운로드) 수: 5곳 모두 서버 없는 0원 정적 구조라 실제 설치 카운터가 아직 없다.
 *   거짓 숫자를 넣지 않기 위해 worlds[].installs 는 null 로 두고, 관제탑은 그때
 *   "앱 설치 카운터: 서버 미연결 (0원 정적 모드 · 연결 대기)" 를 표시한다.
 *   나중에 Firebase/카운터를 붙이면 installs 에 숫자(또는 { count })만 넣으면 카드에 바로 뜬다.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = process.env.WORLDS_3D_OUT || path.join(HERE, '..', 'worlds-3d.json');
const SRC_ROOT = process.env.QA_3D_SRC_DIR || '/workspace/tmp/qa-src-3d';
const GH = 'https://github.com/henry88587113-tech';
const TIMEOUT = Number(process.env.QA_3D_TIMEOUT_MS || 12000);
const INSTALLS_NOTE = '앱 설치 카운터: 서버 미연결 (0원 정적 모드 · 연결 대기)';

export function nowKst() {
  const d = new Date(Date.now() + 9 * 3600 * 1000);
  return d.toISOString().replace('Z', '+09:00');
}
export function nowLabel() {
  const d = new Date(Date.now() + 9 * 3600 * 1000);
  return d.toISOString().slice(5, 16).replace('T', ' ');
}

const norm = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
const stripForOrder = (s) => String(s || '').normalize('NFC').replace(/[.,!?;:。、'"“”‘’`´]/g, '').replace(/\s+/g, '');

/* ── 점검 대상 5곳 ─────────────────────────────────────────── */
const WORLDS = [
  {
    id: 'playon-3d', repo: 'playon-3d', paths: ['js/data'],
    label: 'PLAY ON 3D 통합 허브', short_label: 'PLAY ON 3D', icon: '🎮',
    url: 'https://henry88587113-tech.github.io/playon-3d/',
  },
  {
    id: 'malmun-3d-town', repo: 'malmun-3d-town', paths: ['js/data'],
    label: '말문클릭 3D 한국어 타운', short_label: '말문클릭 3D', icon: '☕',
    url: 'https://henry88587113-tech.github.io/malmun-3d-town/',
  },
  {
    id: 'younggo-3d-escape', repo: 'younggo-3d-escape', paths: ['js/data'],
    label: '영고학원 3D 영어 방탈출', short_label: '영고 3D', icon: '🏫',
    url: 'https://henry88587113-tech.github.io/younggo-3d-escape/',
  },
  {
    id: 'hangyeore-3d-school', repo: 'hangyeore-3d-school', paths: ['js/data'],
    label: '한겨레중학교 3D 반탈출', short_label: '한겨레중 3D', icon: '🏫',
    url: 'https://henry88587113-tech.github.io/hangyeore-3d-school/',
  },
  {
    id: 'uyf-3d-center', repo: 'uyf-3d-center', paths: ['js/data'],
    label: '의왕시청소년수련관 3D 체험관', short_label: '의왕 3D 체험관', icon: '🏛️',
    url: 'https://henry88587113-tech.github.io/uyf-3d-center/',
  },
];

/* ── 문제 기록함 (빈 보기/정답 · 중복 · 복수 정답 분류) ───────── */
function makeIssues() {
  const list = [];
  const counts = { empty: 0, duplicate: 0, multi_answer: 0, other: 0 };
  const add = (msg, kind = 'other') => {
    if (list.length < 200) list.push(msg);
    if (counts[kind] != null) counts[kind] += 1;
  };
  return { list, counts, add };
}

/* ── 라이브 HTTP · PWA 점검 ─────────────────────────────────── */
async function timedFetch(url) {
  const t0 = Date.now();
  try {
    const res = await fetch(url, { redirect: 'follow', cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT) });
    const text = await res.text();
    return { ok: res.ok, status: res.status, ms: Date.now() - t0, text, contentType: res.headers.get('content-type') || '', error: '' };
  } catch (e) {
    const aborted = e && (e.name === 'TimeoutError' || e.name === 'AbortError');
    return {
      ok: false, status: 0, ms: Date.now() - t0, text: '', contentType: '',
      error: aborted ? `${Math.round(TIMEOUT / 1000)}초 안에 응답 없음(시간 초과)` : `연결 실패 (${(e && e.message) || e})`,
    };
  }
}

async function checkLive(cfg) {
  const bust = '?_qa3d=' + Date.now();
  const [page, man, sw] = await Promise.all([
    timedFetch(cfg.url + bust),
    timedFetch(cfg.url + 'manifest.webmanifest' + bust),
    timedFetch(cfg.url + 'sw.js' + bust),
  ]);

  /* 1) 라이브 화면 */
  const title = ((page.text.match(/<title[^>]*>([^<]*)<\/title>/i) || [])[1] || '').trim();
  let httpState = 'green';
  let httpDetail = '';
  if (!page.status) { httpState = 'red'; httpDetail = page.error || '연결 실패'; }
  else if (page.status !== 200) { httpState = 'red'; httpDetail = `HTTP ${page.status} — 화면이 열리지 않음`; }
  else if (!/<html[\s>]/i.test(page.text)) { httpState = 'red'; httpDetail = 'HTTP 200 이지만 HTML 화면이 아님'; }
  else httpDetail = `HTTP 200 OK${title ? ' · ' + title.slice(0, 60) : ''}`;

  /* 2) manifest.webmanifest */
  let mState = 'green';
  let mDetail = '';
  let mName = '';
  let mIcons = 0;
  if (!man.status) { mState = 'red'; mDetail = 'manifest 연결 실패 — ' + (man.error || ''); }
  else if (man.status !== 200) { mState = 'red'; mDetail = `manifest HTTP ${man.status}`; }
  else {
    try {
      const j = JSON.parse(man.text);
      mName = j.name || j.short_name || '';
      const icons = Array.isArray(j.icons) ? j.icons : [];
      mIcons = icons.length;
      const sizes = icons.map((i) => String((i && i.sizes) || ''));
      const has192 = sizes.some((s) => /192/.test(s));
      const has512 = sizes.some((s) => /512/.test(s));
      if (!mName || !j.start_url || !['standalone', 'fullscreen', 'minimal-ui'].includes(j.display)) {
        mState = 'red'; mDetail = 'manifest 필수 항목 누락(name/start_url/display)';
      } else if (!has192 || !has512) {
        mState = 'red'; mDetail = `manifest 아이콘 부족(192 ${has192 ? 'O' : 'X'} · 512 ${has512 ? 'O' : 'X'})`;
      } else {
        mDetail = `manifest 정상 · ${mName}`;
      }
    } catch (e) {
      mState = 'red'; mDetail = 'manifest JSON 파싱 실패';
    }
  }
  const hasManifestLink = /<link[^>]+rel=["']?manifest/i.test(page.text);
  if (!hasManifestLink && httpState === 'green') {
    mState = 'red'; mDetail = (mDetail ? mDetail + ' · ' : '') + 'HTML 에 manifest 링크 없음';
  }

  /* 3) sw.js */
  let sState = 'green';
  let sDetail = '';
  if (!sw.status) { sState = 'red'; sDetail = 'sw.js 연결 실패 — ' + (sw.error || ''); }
  else if (sw.status !== 200) { sState = 'red'; sDetail = `sw.js HTTP ${sw.status}`; }
  else if (!/addEventListener/.test(sw.text) || !/fetch/.test(sw.text)) { sState = 'red'; sDetail = 'sw.js 에 fetch 처리 없음'; }
  else sDetail = 'sw.js 정상';

  const pwaState = mState === 'green' && sState === 'green' ? 'green' : 'red';
  return {
    http: {
      state: httpState, status: page.status, ms: page.ms, title,
      detail: `${httpDetail} · ${page.ms}ms`,
    },
    pwa: {
      state: pwaState,
      installable: pwaState === 'green',
      manifest: { state: mState, status: man.status, ms: man.ms, name: mName, icons: mIcons, detail: mDetail },
      sw: { state: sState, status: sw.status, ms: sw.ms, detail: sDetail },
      detail: pwaState === 'green'
        ? 'PWA 설치 가능 (manifest + sw.js + 아이콘 192·512)'
        : [mState !== 'green' ? mDetail : '', sState !== 'green' ? sDetail : ''].filter(Boolean).join(' / '),
    },
  };
}

/* ── 저장소 동기화 (얕은 sparse clone) ──────────────────────── */
function git(args, cwd) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120000 }).trim();
}
function syncRepo(cfg) {
  const dir = path.join(SRC_ROOT, cfg.id);
  fs.mkdirSync(SRC_ROOT, { recursive: true });
  if (!fs.existsSync(path.join(dir, '.git'))) {
    fs.rmSync(dir, { recursive: true, force: true });
    git(['clone', '-q', '--depth=1', '--filter=blob:none', '--sparse', `${GH}/${cfg.repo}.git`, dir]);
    git(['sparse-checkout', 'set', ...cfg.paths], dir);
    try { git(['checkout', '-q', 'HEAD'], dir); } catch { /* sparse-checkout set 이 이미 체크아웃한다 */ }
  } else {
    try {
      git(['fetch', '-q', '--depth=1', 'origin', 'main'], dir);
      git(['reset', '-q', '--hard', 'FETCH_HEAD'], dir);
    } catch {
      try { git(['remote', 'set-url', 'origin', `${GH}/${cfg.repo}.git`], dir); } catch { /* 무시 */ }
      git(['fetch', '-q', '--depth=1', 'origin', 'main'], dir);
      git(['reset', '-q', '--hard', 'FETCH_HEAD'], dir);
    }
  }
  const commit = git(['rev-parse', '--short', 'HEAD'], dir);
  return { dir, commit };
}

/* ── 문제은행 전수 검사 ─────────────────────────────────────── */

/* 1) PLAY ON 3D — 내장 94문항 (객관식·OX·빈칸·단어배열) + 영어 번역(QEN) */
async function auditPlayon3d(dir, add) {
  const imp = (rel) => import(pathToFileURL(path.join(dir, rel)).href + `?t=${Date.now()}`);
  const ko = await imp('js/data/questions.js');
  const en = await imp('js/data/questions-en.js');
  const BANK = ko.BUILTIN_QUESTIONS || [];
  const QEN = en.QEN || {};
  const ids = new Set();
  const texts = new Map();
  const breakdown = { '객관식': 0, 'OX': 0, '빈칸': 0, '단어배열': 0 };

  for (const q of BANK) {
    const id = String((q && q.id) || '(id 없음)');
    const where = `${id} "${norm(q && q.q).slice(0, 24)}"`;
    if (!q || !q.id) add(`${where}: id 없음`);
    else if (ids.has(q.id)) add(`${where}: id 중복`, 'duplicate');
    if (q && q.id) ids.add(q.id);
    if (!norm(q && q.q)) add(`${where}: 빈 문제`, 'empty');
    const key = norm(q && q.q);
    if (key && texts.has(key)) add(`${where}: 문제 중복 = ${texts.get(key)}`, 'duplicate');
    else if (key) texts.set(key, id);
    if (!norm(q && q.explain)) add(`${where}: 해설 없음`, 'empty');

    const t = q && q.type;
    if (t === 'mcq') {
      breakdown['객관식'] += 1;
      const opts = Array.isArray(q.options) ? q.options.map(norm) : [];
      if (opts.length !== 4) add(`${where}: 보기 4개 아님(${opts.length})`);
      if (opts.some((o) => !o)) add(`${where}: 빈 보기`, 'empty');
      if (new Set(opts).size !== opts.length) add(`${where}: 보기 중복`, 'duplicate');
      const hits = opts.filter((o) => o === norm(q.answer)).length;
      if (!norm(q.answer)) add(`${where}: 빈 정답`, 'empty');
      else if (hits === 0) add(`${where}: 정답이 보기에 없음("${norm(q.answer).slice(0, 24)}")`);
      else if (hits > 1) add(`${where}: 정답이 보기에 ${hits}개(복수 정답)`, 'multi_answer');
    } else if (t === 'ox') {
      breakdown['OX'] += 1;
      const a = String(q.answer == null ? '' : q.answer).trim().toUpperCase();
      if (!['O', 'X'].includes(a)) add(`${where}: OX 정답 오류("${a}")`);
    } else if (t === 'blank') {
      breakdown['빈칸'] += 1;
      const ans = Array.isArray(q.answer) ? q.answer : [q.answer];
      if (!ans.length || ans.some((a) => !norm(a))) add(`${where}: 빈 정답`, 'empty');
    } else if (t === 'order') {
      breakdown['단어배열'] += 1;
      const toks = Array.isArray(q.tokens) ? q.tokens : [];
      if (toks.length < 2) add(`${where}: 토큰 2개 미만`);
      if (toks.some((x) => !norm(x))) add(`${where}: 빈 토큰`, 'empty');
      if (!norm(q.answer)) add(`${where}: 빈 정답`, 'empty');
      else if (toks.length >= 2 && stripForOrder(toks.join(' ')) !== stripForOrder(q.answer)) add(`${where}: 토큰 조합이 정답과 다름`);
    } else {
      add(`${where}: 알 수 없는 유형(${t})`);
    }

    /* 영어 번역(7개국어는 영어로 폴백) */
    const e = QEN[q && q.id];
    if (!e) add(`${where}: 영어 번역 누락`);
    else if (t === 'mcq') {
      const opts = Array.isArray(e[1]) ? e[1].map(norm) : [];
      const ans = norm(e[2]);
      if (opts.length !== 4) add(`${where}: 영어 보기 4개 아님(${opts.length})`);
      else if (opts.some((o) => !o)) add(`${where}: 영어 빈 보기`, 'empty');
      else if (new Set(opts).size !== opts.length) add(`${where}: 영어 보기 중복`, 'duplicate');
      else if (!ans) add(`${where}: 영어 빈 정답`, 'empty');
      else if (opts.filter((o) => o === ans).length !== 1) add(`${where}: 영어 정답이 보기와 불일치(단일 정답 아님)`, 'multi_answer');
    }
  }
  return { total: BANK.length, breakdown };
}

/* 2·3) 말문클릭 3D 타운 / 영고학원 3D 방탈출 — 단어 고르기 풀 + 중급 문장 문제 */
async function auditTownEscape(dir, add, kind) {
  const imp = (rel) => import(pathToFileURL(path.join(dir, rel)).href + `?t=${Date.now()}`);
  const m = await imp('js/data/quiz.js');
  const ids = new Set();
  const breakdown = {};
  const isMalmun = kind === 'malmun';

  /* 단어 고르기(초보) 풀 — 정답은 한국어 뜻(말문) / 영어 단어(영고) */
  const pools = isMalmun
    ? [
        ['number', m.NUMBER_ITEMS || [], false],
        ['day', m.DAY_ITEMS || [], true],
        ['color', m.COLOR_ITEMS || [], true],
        ['basic', m.BASIC_ITEMS || [], true],
        ['cafe', m.CAFE_ITEMS || [], true],
      ]
    : [
        ['number', m.NUMBER_ITEMS || [], false],
        ['day', m.DAY_ITEMS || [], true],
        ['color', m.COLOR_ITEMS || [], true],
        ['core', m.CORE_ITEMS || [], true],
        ['school', m.SCHOOL_ITEMS || [], true],
      ];
  const ansField = isMalmun ? 'ko' : 'en';
  const promptField = isMalmun ? 'en' : 'ko'; // 화면에 보여 주는(한국어 UI) 표시 이름

  for (const [cat, arr, needNames] of pools) {
    breakdown[cat] = arr.length;
    if (arr.length < 3) add(`${cat}: 문제 풀 ${arr.length}개 — 3지선다를 만들려면 3개 이상 필요`);
    const seenAns = new Map();
    const seenPrompt = new Map();
    for (const it of arr) {
      const id = String((it && it.id) || '(id 없음)');
      const where = `${cat}/${id}`;
      if (!it || !it.id) add(`${where}: id 없음`, 'empty');
      else if (ids.has(it.id)) add(`${where}: id 중복`, 'duplicate');
      if (it && it.id) ids.add(it.id);
      const ans = norm(it && it[ansField]);
      if (!ans) add(`${where}: 빈 정답`, 'empty');
      else if (seenAns.has(ans)) add(`${where}: 같은 풀 안에 정답 중복("${ans}") = ${seenAns.get(ans)}`, 'duplicate');
      else seenAns.set(ans, id);
      if (needNames) {
        if (!it || !it.names || !norm(it.names[promptField])) add(`${where}: 표시 이름(names.${promptField}) 없음`, 'empty');
      } else {
        if (!norm(it && it.show)) add(`${where}: 숫자 표시(show) 없음`, 'empty');
        else if (!/^\d+$/.test(String(it.show))) add(`${where}: 숫자 표시 오류("${it.show}")`);
      }
      const shown = needNames ? norm(it && it.names && it.names[promptField]) : norm(it && it.show);
      if (shown) {
        if (seenPrompt.has(shown)) add(`${where}: 표시 문제 중복("${shown.slice(0, 24)}") = ${seenPrompt.get(shown)}`, 'duplicate');
        else seenPrompt.set(shown, id);
      }
    }
  }

  /* 중급(실전) 문장 문제 — 보기 3개 + 정답 번호 */
  const inter = m.INTER_QUESTIONS || [];
  breakdown['inter'] = inter.length;
  const interSeen = new Map();
  for (const q of inter) {
    const id = String((q && q.id) || '(id 없음)');
    const where = `중급/${id}`;
    if (!q || !q.id) add(`${where}: id 없음`, 'empty');
    else if (ids.has(q.id)) add(`${where}: id 중복`, 'duplicate');
    if (q && q.id) ids.add(q.id);
    if (!norm(q && q.show)) add(`${where}: 빈 문제`, 'empty');
    const key = norm(q && q.show);
    if (key && interSeen.has(key)) add(`${where}: 문제 중복 = ${interSeen.get(key)}`, 'duplicate');
    else if (key) interSeen.set(key, id);
    const o = Array.isArray(q && q.options) ? q.options.map(norm) : [];
    if (o.length !== 3) add(`${where}: 보기 3개 아님(${o.length})`);
    if (o.some((x) => !x)) add(`${where}: 빈 보기`, 'empty');
    if (new Set(o).size !== o.length) add(`${where}: 보기 중복`, 'duplicate');
    if (!Number.isInteger(q && q.answer) || q.answer < 0 || q.answer >= Math.max(o.length, 1)) add(`${where}: 정답 번호 오류(${q && q.answer})`);
    else if (!o[q.answer]) add(`${where}: 빈 정답`, 'empty');
    if (!norm(q && q.tts)) add(`${where}: 읽기 문장(tts) 없음`, 'empty');
  }

  /* 스마트 출제 시뮬레이션 — 한 판 중복 0건 · 보기 정상 · 초보 필수 영역 포함 */
  let roundFail = 0;
  if (typeof m.generateRound === 'function' && typeof m.validateRound === 'function') {
    for (let seed = 1; seed <= 10; seed++) {
      for (const [level, count] of [['beginner', 10], ['inter', 10]]) {
        try {
          const r = m.generateRound({ level, count, seed });
          const v = m.validateRound(r, level);
          if (!v.ok || r.length !== count) {
            roundFail += 1;
            if (roundFail <= 3) add(`출제 시뮬레이션 ${level} seed ${seed}: ${JSON.stringify(v).slice(0, 140)}`);
          }
        } catch (e) {
          roundFail += 1;
          if (roundFail <= 3) add(`출제 시뮬레이션 오류 ${level}: ${(e && e.message) || e}`);
        }
      }
    }
  }
  const total = typeof m.allQuestions === 'function' ? m.allQuestions('ko').length : Object.values(breakdown).reduce((a, b) => a + b, 0);
  return { total, breakdown, round_fail: roundFail };
}

/* 4·5) 한겨레중학교 3D 반탈출 / 의왕시청소년수련관 3D 체험관 — 4지선다 60문항 */
async function auditSchoolBank(dir, add, kind) {
  const imp = (rel) => import(pathToFileURL(path.join(dir, rel)).href + `?t=${Date.now()}`);
  const m = await imp('js/data/questions.js');
  const Q = m.QUESTIONS || [];
  const ids = new Set();
  const texts = new Map();
  const breakdown = {};
  let zoneKo = {};

  if (kind === 'uyf') {
    try {
      const c = await imp('js/data/center.js');
      zoneKo = Object.fromEntries((c.ZONES || []).map((z) => [z.id, z.ko || z.id]));
      breakdown['존'] = (c.ZONES || []).length;
    } catch { /* 존 라벨은 참고용 */ }
  }
  const SUBJECTS = kind === 'hangyeore' ? ['korean', 'english', 'math', 'social', 'science'] : null;

  for (const q of Q) {
    const id = String((q && q.id) || '(id 없음)');
    const where = `${id} "${norm(q && q.q).slice(0, 24)}"`;
    if (!q || !q.id) add(`${where}: id 없음`, 'empty');
    else if (ids.has(q.id)) add(`${where}: id 중복`, 'duplicate');
    if (q && q.id) ids.add(q.id);
    if (!norm(q && q.q)) add(`${where}: 빈 문제`, 'empty');
    const key = norm(q && q.q);
    if (key && texts.has(key)) add(`${where}: 문제 중복 = ${texts.get(key)}`, 'duplicate');
    else if (key) texts.set(key, id);

    const o = Array.isArray(q && q.options) ? q.options.map(norm) : [];
    if (o.length !== 4) add(`${where}: 보기 4개 아님(${o.length})`);
    if (o.some((x) => !x)) add(`${where}: 빈 보기`, 'empty');
    if (new Set(o).size !== o.length) add(`${where}: 보기 중복`, 'duplicate');
    if (!Number.isInteger(q && q.answer) || q.answer < 0 || q.answer > 3) add(`${where}: 정답 번호 오류(${q && q.answer})`);
    else if (!o[q.answer]) add(`${where}: 빈 정답`, 'empty');
    if (!norm(q && q.explain)) add(`${where}: 해설 없음`, 'empty');

    if (kind === 'hangyeore') {
      if (![1, 2, 3].includes(q && q.grade)) add(`${where}: 학년 오류(${q && q.grade})`);
      if (!SUBJECTS.includes(q && q.subject)) add(`${where}: 과목 오류(${q && q.subject})`);
      const g = `${q && q.grade}학년`;
      breakdown[g] = (breakdown[g] || 0) + 1;
    } else {
      if (zoneKo['존'] && !zoneKo[q && q.zone]) add(`${where}: 알 수 없는 존(${q && q.zone})`);
      if (!['e', 'm'].includes(q && q.level)) add(`${where}: 난이도(level) 오류(${q && q.level})`);
      const z = zoneKo[q && q.zone] ? `${zoneKo[q.zone]}` : String((q && q.zone) || '?');
      breakdown[z] = (breakdown[z] || 0) + 1;
    }
  }

  /* 사이트 자체 감사 함수(auditBank)도 함께 확인 */
  if (typeof m.auditBank === 'function') {
    try {
      const a = m.auditBank([]);
      if (a && a.ok === false && Array.isArray(a.problems)) a.problems.slice(0, 8).forEach((p) => add(`사이트 감사: ${p}`));
    } catch (e) { add(`사이트 감사 실행 오류: ${(e && e.message) || e}`); }
  }
  if (kind === 'uyf') delete breakdown['존'];
  return { total: Q.length, breakdown };
}

async function auditQuestions(cfg, dir, add) {
  if (cfg.id === 'playon-3d') return auditPlayon3d(dir, add);
  if (cfg.id === 'malmun-3d-town') return auditTownEscape(dir, add, 'malmun');
  if (cfg.id === 'younggo-3d-escape') return auditTownEscape(dir, add, 'younggo');
  if (cfg.id === 'hangyeore-3d-school') return auditSchoolBank(dir, add, 'hangyeore');
  if (cfg.id === 'uyf-3d-center') return auditSchoolBank(dir, add, 'uyf');
  throw new Error(`알 수 없는 3D 월드 id: ${cfg.id}`);
}

/* ── 실행 ───────────────────────────────────────────────────── */
async function main() {
  const started = Date.now();
  const worlds = await Promise.all(WORLDS.map(async (cfg) => {
    const t0 = Date.now();
    const issues = makeIssues();

    let live;
    try { live = await checkLive(cfg); } catch (e) {
      live = {
        http: { state: 'red', status: 0, ms: 0, title: '', detail: `점검 오류: ${(e && e.message) || e}` },
        pwa: { state: 'red', installable: false, manifest: { state: 'red', detail: '점검 못 함' }, sw: { state: 'red', detail: '점검 못 함' }, detail: '점검 못 함' },
      };
    }

    let questions;
    let commit = '';
    let error = '';
    const q0 = Date.now();
    try {
      const synced = syncRepo(cfg);
      commit = synced.commit;
      const res = await auditQuestions(cfg, synced.dir, issues.add);
      questions = {
        state: issues.list.length ? 'red' : 'green',
        total: res.total || 0,
        problems: issues.list.length,
        problem_samples: issues.list.slice(0, 12),
        ...issues.counts,
        breakdown: res.breakdown || {},
        ms: Date.now() - q0,
        error: '',
      };
    } catch (e) {
      error = String((e && e.stderr ? e.stderr : (e && e.message) || e)).split('\n').slice(0, 3).join(' ').slice(0, 240);
      issues.add(`문제은행 검사 실패 — ${error}`);
      questions = {
        state: 'red', total: 0, problems: issues.list.length,
        problem_samples: issues.list.slice(0, 12), ...issues.counts,
        breakdown: {}, ms: Date.now() - q0, error,
      };
    }

    const state = live.http.state === 'green' && live.pwa.state === 'green' && questions.state === 'green' ? 'green' : 'red';
    return {
      id: cfg.id, label: cfg.label, short_label: cfg.short_label, icon: cfg.icon,
      url: cfg.url, repo: cfg.repo, commit,
      state,
      ms: Date.now() - t0,
      http: live.http,
      pwa: live.pwa,
      questions,
      installs: null,
      installs_note: INSTALLS_NOTE,
      error,
    };
  }));

  const totalQ = worlds.reduce((a, w) => a + w.questions.total, 0);
  const totalP = worlds.reduce((a, w) => a + w.questions.problems, 0);
  const red = worlds.filter((w) => w.state === 'red').length;
  const payload = {
    checked_at: nowKst(),
    checked_at_label: nowLabel(),
    version: 1,
    worlds_total: worlds.length,
    state: red ? 'red' : 'green',
    green: worlds.length - red,
    red,
    amber: 0,
    total_questions: totalQ,
    total_problems: totalP,
    installs_connected: false,
    installs_note: INSTALLS_NOTE,
    worlds,
    ms: Date.now() - started,
    note: '3D 월드 5곳의 라이브 HTTP 200·응답 시간·PWA 설치 가능 여부(manifest.webmanifest + sw.js + 아이콘 192·512)와 문제은행 전 문항(빈 보기·빈 정답·중복·단일 정답·보기 개수·해설)을 검사한 결과입니다. 5곳 모두 서버 없는 0원 정적 구조라 실제 앱 설치(다운로드) 카운터는 아직 미연결(installs: null)이며, Firebase/카운터를 연결해 숫자를 채우면 관제탑 카드에 바로 표시됩니다.',
  };

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(payload, null, 2) + '\n');

  console.log('── 3D 월드 5곳 통합 점검 ─────────────────────────────');
  for (const w of worlds) {
    const tag = w.state === 'green' ? '🟢' : '🔴';
    const pwa = w.pwa.installable ? `PWA 설치 가능(manifest ${w.pwa.manifest.ms}ms · sw ${w.pwa.sw.ms}ms)` : `PWA 미흡(${w.pwa.detail})`;
    console.log(`${tag} ${w.label}: HTTP ${w.http.status || 'ERR'} ${w.http.ms}ms · ${pwa} · 문제은행 ${w.questions.total}문항 · 오류 ${w.questions.problems}건${w.commit ? ` · ${w.repo}@${w.commit}` : ''}`);
    for (const p of w.questions.problem_samples.slice(0, 5)) console.log(`     - ${p}`);
    if (w.error) console.log(`     ! ${w.error}`);
  }
  console.log(`\n전체 ${worlds.length}곳 · 정상 ${payload.green} · 오류 ${payload.red} · 문항 ${totalQ}개 · 문제 ${totalP}건 · ${red ? '❌ 실패' : '✅ 통과'} · 저장 ${OUT}`);
  process.exit(red ? 1 : 0);
}

main().catch((e) => {
  console.error('qa-3d-worlds 실행 오류:', e);
  process.exit(2);
});
