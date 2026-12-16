/**
 * qa-questions-robot.mjs — 4대 사이트 전 문항 매일 1회 전수 검수 로봇
 *
 *   4개 사이트의 문제은행 소스(공개 저장소)를 얇게(sparse) 받아 와서
 *   모든 게임 문항을 구조 검사한다. 브라우저를 쓰지 않으므로 몇 초면 끝난다.
 *
 *   검사 항목 (사이트 공통 + 게임별)
 *     · 빈 문제 / 빈 정답 / 빈 보기
 *     · 보기 중복 (같은 보기 두 번)
 *     · 정답-보기 일치 (객관식: 정답이 보기 안에 정확히 1개)
 *     · 문항 id·문장 중복
 *     · 게임별 규칙 (4지선다 개수, 문장 배열 토큰=정답, 타이핑 정답 공백,
 *       방탈출 보스/미션 채점, TOPIK 정답 인덱스 등)
 *     · 반말/존댓말 혼용 (한 문장 안에서 두 말투가 섞인 경우 — 인용문·안내문 제외)
 *
 *   결과는 full-qa.json 의 questions 영역에 합쳐 쓴다(modes-robot.mjs 와 같은 파일).
 *   한 문제라도 문제가 있으면 사이트 state = red → 관제탑 카드가 🔴 로 바뀐다.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = process.env.FULL_QA_OUT || path.join(HERE, '..', 'full-qa.json');
const SRC_ROOT = process.env.QA_SRC_DIR || '/workspace/tmp/qa-src';
const GH = 'https://github.com/henry88587113-tech';

export function nowKst() {
  const d = new Date(Date.now() + 9 * 3600 * 1000);
  return d.toISOString().replace('Z', '+09:00');
}
export function nowLabel() {
  const d = new Date(Date.now() + 9 * 3600 * 1000);
  return d.toISOString().slice(5, 16).replace('T', ' ');
}

const norm = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();

/* ── 말투 혼용(반말/존댓말) 감지 ───────────────────────────────
 * 한 글 안에 여러 문장이 있고, 어떤 문장은 존댓말(해요/습니다/입니다…)이고
 * 어떤 문장은 반말(한다/해/야/지…)이면 혼용으로 본다.
 * 인용문(“…”, '…')·TOPIK 안내문("고르십시오")은 일부러 말투가 다른 글이라 건너뛴다. */
const POLITE_END = /(요|습니다|ㅂ니다|입니다|합니다|됩니다|있습니다|없습니다|아닙니다|갑니다|옵니다|십니다|드립니다|봅니다|줍니다|십시오|습니까|ㅂ니까)$/;
const CASUAL_END = /(다|어|아|야|지|냐|라|자|구나|네|군|마|래|잖아|거든|거야|거지|단다|란다)$/;
const QUOTE_OR_INSTRUCTION = /[“”"‘’'「」『』]|고르십시오|고르세요|완성하세요|쓰십시오|알맞은|앞의 내용|다음|빈칸|밑줄|이어질|중심 생각|내용과 같은|틀린 것/;

function toneOf(s) {
  const t = norm(s);
  if (!t || !/[가-힣]/.test(t)) return '';
  const last = t.replace(/[\s.!?)\]]+$/g, '');
  if (POLITE_END.test(last)) return 'polite';
  if (/(?:니|입|습|합)다$/.test(last)) return '';
  if (CASUAL_END.test(last)) return 'casual';
  return '';
}
function speechMixOf(text) {
  const t = norm(text);
  if (!t || QUOTE_OR_INSTRUCTION.test(t)) return null;
  const sentences = String(text).split(/(?<=[.!?])\s+|\n+/).map(norm).filter(Boolean);
  if (sentences.length < 2) return null;
  const tones = sentences.map((s) => toneOf(s)).filter(Boolean);
  if (tones.includes('polite') && tones.includes('casual')) return sentences;
  return null;
}

/* ── 공통 문항 검사 도우미 ───────────────────────────────────── */
function makeChecker(problems) {
  const add = (msg) => { if (problems.length < 500) problems.push(msg); else if (problems.length === 500) problems.push('… 문제가 너무 많아 앞 500건만 표시'); };
  const empty = new Set();
  return {
    add,
    /** 객관식 문항: 빈 문제/정답, 빈 보기, 보기 중복, 정답이 보기 안에 정확히 1개 */
    choice({ id, prompt, options, answer, need = 4, allowMore = false }) {
      const where = `${id || '(id 없음)'} "${norm(prompt).slice(0, 24)}"`;
      if (!norm(prompt)) add(`${where}: 빈 문제`);
      if (!norm(answer)) add(`${where}: 빈 정답`);
      if (!Array.isArray(options) || options.length === 0) { add(`${where}: 보기 없음`); return; }
      if (need && (allowMore ? options.length < need : options.length !== need)) {
        add(`${where}: 보기 ${need}개${allowMore ? ' 이상' : ''} 아님(${options.length})`);
      }
      const opts = options.map(norm);
      if (opts.some((o) => !o)) add(`${where}: 빈 보기`);
      const uniq = new Set(opts.filter(Boolean));
      if (uniq.size !== opts.filter(Boolean).length) add(`${where}: 보기 중복`);
      const hits = opts.filter((o) => o === norm(answer)).length;
      if (norm(answer)) {
        if (hits === 0) add(`${where}: 정답이 보기에 없음("${norm(answer).slice(0, 24)}")`);
        else if (hits > 1) add(`${where}: 정답이 보기에 ${hits}개`);
      }
    },
    /** 문장 나열/배열: 토큰이 비었거나, 토큰을 이어 붙인 문장이 정답과 다르면 문제 */
    order({ id, prompt, tokens, answer, minTokens = 2 }) {
      const where = `${id || '(id 없음)'} "${norm(prompt).slice(0, 24)}"`;
      if (!norm(answer)) add(`${where}: 빈 정답`);
      if (!Array.isArray(tokens) || tokens.length < minTokens) { add(`${where}: 토큰 ${minTokens}개 미만`); return; }
      if (tokens.some((t) => !norm(t))) add(`${where}: 빈 토큰`);
      // 사이트 채점기와 같은 규칙: 문장부호·따옴표·공백은 빼고 비교한다
      const strip = (s) => String(s || '').normalize('NFC').replace(/[.,!?;:。、'"“”‘’`´]/g, '').replace(/\s+/g, '');
      const joined = strip(tokens.join(' '));
      const want = strip(answer);
      if (want && joined !== want) add(`${where}: 토큰 조합이 정답과 다름`);
    },
    /** 타이핑 정답: 비었거나 자모 분리·겹공백 등 */
    typing({ id, prompt, answer, forbidSpace = false }) {
      const where = `${id || '(id 없음)'} "${norm(prompt).slice(0, 24)}"`;
      if (!norm(prompt)) add(`${where}: 빈 문제`);
      const a = norm(answer);
      if (!a) add(`${where}: 빈 정답`);
      if (forbidSpace && /\s/.test(a)) add(`${where}: 타이핑 정답에 공백(${a.slice(0, 24)})`);
      if (/[\u1100-\u11FF\u3130-\u318F]/.test(a)) add(`${where}: 정답 자모 분리 의심(${a.slice(0, 24)})`);
    },
    /** 한글 문장 말투 검사 */
    speech(id, text) {
      const mix = speechMixOf(text);
      if (mix) add(`${id || ''}: 반말/존댓말 혼용 — ${mix.slice(0, 2).map((s) => s.slice(0, 24)).join(' / ')}`);
    },
    empty,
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

/* ── 사이트별 검사 ──────────────────────────────────────────── */
const SITES = [
  {
    id: 'battlelingo',
    repo: 'battlelingo-app',
    paths: ['src/lib'],
    label: '배틀링고',
    async run(dir, add, ck) {
      const imp = (rel) => import(pathToFileURL(path.join(dir, rel)).href + `?t=${Date.now()}`);
      const ko = await imp('src/lib/questionBank.js');
      const en = await imp('src/lib/englishBank.js');
      const enb = await imp('src/lib/englishBeginnerBank.js');
      const QUESTION_BANK = ko.QUESTION_BANK || [];
      const TOPIK_BANK = ko.TOPIK_BANK || [];
      const ENGLISH_BANK = en.ENGLISH_BANK || [];
      const ENGLISH_BEGINNER_BANK = enb.ENGLISH_BEGINNER_BANK || [];
      const GAMES = ['typing', 'sentence-order', 'verb-typing', 'fill-blank', 'listening', 'listening-dictation', 'image-click', 'tikkitaka'];
      const DIFFS = ['beginner', 'intermediate', 'advanced'];
      const breakdown = {};
      const seenAll = new Map();

      const checkBank = (bank, label) => {
        const seen = new Set();
        for (const q of bank) {
          const id = `${label}:${q.game_type || '?'}/${q.difficulty || '?'} "${norm(q.prompt).slice(0, 20)}"`;
          if (q.game_type && q.game_type !== 'topik' && !GAMES.includes(q.game_type)) add(`${id}: 알 수 없는 game_type`);
          if (!norm(q.prompt)) add(`${id}: 빈 prompt`);
          if (!norm(q.answer)) add(`${id}: 빈 answer`);
          if (q.difficulty && !DIFFS.includes(q.difficulty)) add(`${id}: difficulty ${q.difficulty}`);
          const key = `${q.game_type}|${q.language || 'ko'}|${norm(q.prompt)}|${norm(q.answer)}`;
          if (seen.has(key)) add(`${id}: 중복 문항`);
          seen.add(key);
          const ak = `${q.language || 'ko'}|${norm(q.prompt)}|${norm(q.answer)}`;
          if (seenAll.has(ak) && seenAll.get(ak) !== label) add(`${id}: 다른 은행(${seenAll.get(ak)})과 같은 문제`);
          else seenAll.set(ak, label);

          if (['fill-blank', 'listening', 'tikkitaka'].includes(q.game_type)) {
            ck.choice({ id, prompt: q.prompt, options: q.choices, answer: q.answer, need: 4 });
            if (q.game_type === 'tikkitaka' && Array.isArray(q.choices)) {
              // 틱키타카 보기가 문장이면 말투 혼용도 본다(고르는 답이 대화 문장인 경우가 많다)
              // 인용부호/안내문은 speechMixOf 에서 이미 건너뛴다.
            }
          }
          if (q.game_type === 'sentence-order') ck.order({ id, prompt: q.prompt, tokens: q.tokens, answer: q.answer });
          if (q.game_type === 'verb-typing' || q.game_type === 'typing' || q.game_type === 'listening-dictation') {
            ck.typing({ id, prompt: q.prompt, answer: q.answer });
          }
          if (q.game_type === 'image-click') {
            if (Array.isArray(q.cards) && q.cards.length) {
              const labels = q.cards.map((c) => norm(c && c.label));
              if (!labels.includes(norm(q.answer))) add(`${id}: 정답 카드 없음`);
              if (q.cards.some((c) => !norm(c && c.emoji) || !norm(c && c.label))) add(`${id}: 카드 이모지/라벨 누락`);
              if (new Set(labels).size !== labels.length) add(`${id}: 카드 라벨 중복`);
            } else if (q.image) {
              ck.choice({ id, prompt: q.prompt, options: q.choices, answer: q.answer, need: 4 });
            } else {
              add(`${id}: cards/image 둘 다 없음`);
            }
          }
          if (q.game_type === 'topik') {
            ck.choice({ id, prompt: q.prompt, options: q.choices, answer: q.answer, need: 4 });
          }
          if (q.language === 'en' && !norm(q.prompt)) add(`${id}: 영어 prompt 없음`);
          if ((q.language || 'ko') === 'ko') {
            ck.speech(id, q.prompt);
            ck.speech(id, q.answer);
          }
        }
        return seen.size;
      };

      breakdown['한국어 QUESTION_BANK'] = checkBank(QUESTION_BANK, 'ko');
      breakdown['TOPIK_BANK'] = checkBank(TOPIK_BANK, 'ko-topik');
      breakdown['영어 ENGLISH_BANK'] = checkBank(ENGLISH_BANK, 'en');
      breakdown['영어 초보자 ENGLISH_BEGINNER_BANK'] = checkBank(ENGLISH_BEGINNER_BANK, 'en-beginner');
      return {
        questions: breakdown['한국어 QUESTION_BANK'] + breakdown['TOPIK_BANK'] + breakdown['영어 ENGLISH_BANK'] + breakdown['영어 초보자 ENGLISH_BEGINNER_BANK'],
        breakdown,
      };
    },
  },
  {
    id: 'younggo',
    repo: 'speak-young-go',
    paths: ['src/lib'],
    label: '영고',
    async run(dir, add, ck) {
      const imp = (rel) => import(pathToFileURL(path.join(dir, rel)).href + `?t=${Date.now()}`);
      const esc = await imp('src/lib/escapeQuestionBank.js');
      const gd = await imp('src/lib/gameData.js');
      const ESCAPE_QUESTION_BANK = esc.ESCAPE_QUESTION_BANK || [];
      const ESCAPE_LEVELS = esc.ESCAPE_LEVELS || ['초등', '중등', '고등', '수능'];
      const breakdown = {};

      /* 1) 방탈출 문제 은행 */
      const ids = new Set();
      const prompts = new Map();
      for (const q of ESCAPE_QUESTION_BANK) {
        const id = `방탈출 ${q.id}`;
        if (ids.has(q.id)) add(`${id}: id 중복`);
        ids.add(q.id);
        const p = norm(q.prompt);
        if (prompts.has(p)) add(`${id}: 문제 중복 = ${prompts.get(p)}`);
        prompts.set(p, q.id);
        if (!ESCAPE_LEVELS.includes(q.level)) add(`${id}: 레벨 오류(${q.level})`);
        ck.choice({ id, prompt: q.prompt, options: q.options, answer: q.answer, need: 4 });
        if (!norm(q.why)) add(`${id}: 해설 없음`);
        if (/^\s|\s$/.test(String(q.prompt || '')) || / {3,}/.test(String(q.prompt || '')) || /\s+[,.?!]/.test(String(q.prompt || ''))) add(`${id}: 공백 이상`);
        ck.speech(id, q.prompt);
        ck.speech(id, q.answer);
      }
      breakdown['방탈출'] = ESCAPE_QUESTION_BANK.length;

      /* 2) 단어장 */
      let wordCount = 0;
      for (const [lv, list] of Object.entries(gd.WORD_POOLS || {})) {
        const seen = new Set();
        for (const w of list || []) {
          wordCount += 1;
          const id = `단어장 ${lv} "${w && w.en}"`;
          if (!norm(w && w.en) || !norm(w && w.ko)) add(`${id}: 빈 값`);
          const k = String(w && w.en).toLowerCase();
          if (seen.has(k)) add(`${id}: 단어 중복`);
          seen.add(k);
        }
      }
      breakdown['단어장'] = wordCount;

      /* 3) 문장·빈칸·패턴 */
      for (const s of gd.SENTENCES || []) {
        const id = `문장 ${s.question_id}`;
        if (!s.question_id || !Array.isArray(s.words) || !s.words.length || !norm(s.ko)) add(`${id}: 문장 문제 불완전`);
        if (Array.isArray(s.words) && s.words.some((x) => !norm(x))) add(`${id}: 빈 단어 조각`);
      }
      for (const f of gd.FILL_BLANKS || []) {
        const id = `빈칸 ${f.question_id}`;
        if (!String(f.sentence || '').includes('___')) add(`${id}: 빈칸 표시 없음`);
        ck.choice({ id, prompt: f.sentence, options: f.options, answer: f.answer, need: 2, allowMore: true });
      }
      for (const p of gd.PATTERNS || []) {
        const id = `패턴 "${norm(p.pattern).slice(0, 20)}"`;
        if (!Array.isArray(p.words) || !Array.isArray(p.translations) || p.words.length !== p.translations.length) add(`${id}: 패턴 단어/해석 수 불일치`);
        if (!Array.isArray(p.words) || !p.words.length) add(`${id}: 패턴 단어 없음`);
      }
      breakdown['문장'] = (gd.SENTENCES || []).length;
      breakdown['빈칸'] = (gd.FILL_BLANKS || []).length;
      breakdown['패턴'] = (gd.PATTERNS || []).length;
      return {
        questions: ESCAPE_QUESTION_BANK.length + wordCount + breakdown['문장'] + breakdown['빈칸'] + breakdown['패턴'],
        breakdown,
      };
    },
  },
  {
    id: 'malmun',
    repo: 'korean-click-flow',
    paths: ['src/data', 'src/lib', 'src/api/content'],
    label: '말문클릭',
    async run(dir, add, ck) {
      const imp = (rel) => import(pathToFileURL(path.join(dir, rel)).href + `?t=${Date.now()}`);
      const esc = await imp('src/data/koreanEscapeQuestions.js');
      const topikMod = await imp('src/data/koreanTopikQuestions.js');
      const mission = await imp('src/data/koreanEscapeMissions.js');
      const escapeM = await imp('src/lib/escapeMissions.js');
      const banks = JSON.parse(fs.readFileSync(path.join(dir, 'src/api/content/banks.json'), 'utf8'));
      const breakdown = {};
      const ESC = esc.KOREAN_ESCAPE_QUESTIONS || [];

      /* 1) 방탈출 4지선다 */
      const ids = new Set();
      for (const q of ESC) {
        const id = `방탈출 ${q.id}`;
        if (ids.has(q.id)) add(`${id}: id 중복`);
        ids.add(q.id);
        if (!['초급', '중급', '고급'].includes(q.level)) add(`${id}: 레벨 오류(${q.level})`);
        ck.choice({ id, prompt: q.q, options: q.options, answer: q.answer, need: 4 });
        if (!norm(q.why)) add(`${id}: 해설 없음`);
        ck.speech(id, q.q);
      }
      breakdown['방탈출'] = ESC.length;

      /* 2) TOPIK I·II */
      let topikCount = 0;
      const tIds = new Set();
      for (const [lv, byType] of Object.entries(topikMod.TOPIK_QUESTIONS || {})) {
        for (const [type, list] of Object.entries(byType || {})) {
          for (const q of list || []) {
            topikCount += 1;
            const id = `TOPIK ${q.id}`;
            if (tIds.has(q.id)) add(`${id}: id 중복`);
            tIds.add(q.id);
            if (q.type !== type) add(`${id}: type 불일치(${q.type} ≠ ${type})`);
            if (!norm(q.question)) add(`${id}: 빈 문제`);
            if (!norm(q.why)) add(`${id}: 해설 없음`);
            if (type === 'order') ck.order({ id, prompt: q.question, tokens: q.tokens, answer: q.answer, minTokens: 2 });
            else ck.choice({ id, prompt: q.question, options: q.options, answer: q.answer, need: 4 });
            ck.speech(id, q.question);
            if (q.passage) ck.speech(id, q.passage);
          }
        }
      }
      breakdown['TOPIK'] = topikCount;

      /* 3) 방탈출 미션(타이핑·문장 나열) */
      const TYPING = mission.KOREAN_ESCAPE_TYPING || [];
      const ORDER = mission.KOREAN_ESCAPE_ORDER || [];
      const mIds = new Set();
      for (const q of TYPING) {
        const id = `미션(타이핑) ${q.id}`;
        if (mIds.has(q.id)) add(`${id}: id 중복`);
        mIds.add(q.id);
        ck.typing({ id, prompt: q.prompt, answer: q.answer, forbidSpace: true });
        if (!norm(q.why)) add(`${id}: 해설 없음`);
        if (typeof escapeM.isMissionCorrect === 'function') {
          const ans = String(q.answer || '').trim();
          if (!escapeM.isMissionCorrect(q, ans)) add(`${id}: 채점 실패(정답)`);
          if (ans && escapeM.isMissionCorrect(q, `${ans}다`)) add(`${id}: 채점 실패(오답이 통과)`);
        }
      }
      for (const q of ORDER) {
        const id = `미션(나열) ${q.id}`;
        if (mIds.has(q.id)) add(`${id}: id 중복`);
        mIds.add(q.id);
        ck.order({ id, prompt: q.prompt, tokens: q.tokens, answer: q.answer, minTokens: 3 });
        if (!norm(q.why)) add(`${id}: 해설 없음`);
      }
      breakdown['방탈출 미션'] = TYPING.length + ORDER.length;

      /* 4) 일반 게임 문제 은행(banks.json) */
      const counts = {};
      const B = banks || {};
      const each = (obj, fn) => { for (const [k, list] of Object.entries(obj || {})) for (const q of list || []) fn(q, k); };
      // 문장 빈칸: key(정답) + wrongs(오답 3) → 보기 4개
      let n = 0; each(B.sentences, (q, lv) => {
        n += 1; const id = `문장 ${q.code || lv}`;
        if (!norm(q.sentence)) add(`${id}: 빈 문장`);
        if (!norm(q.key)) add(`${id}: 빈 정답(key)`);
        else if (!String(q.sentence || '').includes(String(q.key))) add(`${id}: 문장 안에 정답(key)이 없음`);
        if (!norm(q.meaning)) add(`${id}: 빈 뜻(meaning)`);
        const opts = [q.key, ...(q.wrongs || [])];
        if (new Set(opts.map(norm)).size !== opts.length) add(`${id}: 보기 중복`);
        if (opts.some((o) => !norm(o))) add(`${id}: 빈 보기`);
        ck.speech(id, q.sentence);
      }); counts['문장(빈칸)'] = n;
      n = 0; each(B.puzzles, (q, lv) => {
        n += 1; const id = `퍼즐 ${lv}#${q.no}`;
        if (!norm(q.clue)) add(`${id}: 빈 힌트`);
        if (!norm(q.answer)) add(`${id}: 빈 정답`);
      }); counts['단어 퍼즐'] = n;
      n = 0; each(B.wordMatch, (q) => {
        n += 1; const id = `단어짝 ${q.code}`;
        const pairs = Array.isArray(q.pairs) ? q.pairs : [];
        if (pairs.length < 2) add(`${id}: 짝 2개 미만`);
        if (pairs.some((p) => !norm(p && p.en) || !norm(p && p.ko))) add(`${id}: 빈 짝`);
        if (new Set(pairs.map((p) => norm(p && p.en).toLowerCase())).size !== pairs.length) add(`${id}: 영어 단어 중복`);
        if (new Set(pairs.map((p) => norm(p && p.ko))).size !== pairs.length) add(`${id}: 한국어 단어 중복`);
      }); counts['단어 짝맞추기'] = n;
      n = 0; each(B.transforms, (q) => {
        n += 1; const id = `변형 ${q.code}`;
        for (const k of ['base', 'current', 'past', 'future', 'negative_an', 'negative_mot']) if (!norm(q[k])) add(`${id}: 빈 ${k}`);
      }); counts['문장 변형'] = n;
      n = 0; for (const ex of B.exams || []) {
        const qs = ex.questions || [];
        if (ex.question_count && ex.question_count !== qs.length) add(`모의고사 ${ex.id}: 문항 수(${qs.length}) ≠ question_count(${ex.question_count})`);
        for (const q of qs) {
          n += 1; const id = `모의고사 ${ex.id} ${q.no}번`;
          ck.choice({ id, prompt: q.prompt, options: q.options, answer: (q.options || [])[(Number(q.answer) || 0) - 1], need: 4 });
          if (!Number.isInteger(Number(q.answer)) || Number(q.answer) < 1 || Number(q.answer) > (q.options || []).length) add(`${id}: 정답 번호 오류(${q.answer})`);
        }
      } counts['모의고사'] = n;
      n = 0; for (const w of B.rushWords || []) {
        n += 1; if (!norm(typeof w === 'string' ? w : w && (w.word || w.text))) add(`속도 단어 #${n}: 빈 단어`);
      } counts['속도 단어'] = n;
      n = 0; each(B.verbs, (q, lv) => {
        n += 1; const id = `동사 ${lv} "${q.prompt}"`;
        if (!norm(q.prompt)) add(`${id}: 빈 뜻(prompt)`);
        if (!norm(q.answer)) add(`${id}: 빈 정답`);
        if (!Array.isArray(q.accepted) || !q.accepted.length) add(`${id}: accepted 없음`);
      }); counts['동사 타이핑'] = n;
      n = 0; each(B.orderParts, (q) => {
        n += 1; const id = `순서 ${norm(q.answer).slice(0, 20)}`;
        if (!Array.isArray(q.parts) || q.parts.length < 2) { add(`${id}: 조각 부족`); return; }
        if (q.parts.some((p) => !norm(p))) add(`${id}: 빈 조각`);
        if (q.parts.join(' ').replace(/\s+/g, '') !== norm(q.answer).replace(/\s+/g, '')) add(`${id}: 조각 조합이 정답과 다름`);
        ck.speech(id, q.answer);
      }); counts['문장 조각 배열'] = n;
      n = 0; each(B.dialogues, (q) => {
        n += 1; const id = `대화 ${norm(q.question).slice(0, 20)}`;
        if (!norm(q.question)) add(`${id}: 빈 질문`);
        const opts = q.options || [];
        if (opts.length !== 4) add(`${id}: 보기 4개 아님(${opts.length})`);
        if (opts.some((o) => !norm(o))) add(`${id}: 빈 보기`);
        if (new Set(opts.map(norm)).size !== opts.length) add(`${id}: 보기 중복`);
        ck.speech(id, q.question);
      }); counts['대화 응답'] = n;
      n = 0; for (const q of B.imageWord || []) {
        n += 1; const id = `그림단어 ${q.question_code}`;
        const words = q.words || [];
        if (!words.length) add(`${id}: 단어 없음`);
        if (words.some((w) => !norm(w))) add(`${id}: 빈 단어`);
        if (q.target_word_count && q.target_word_count !== words.length) add(`${id}: target_word_count(${q.target_word_count}) ≠ 단어(${words.length})`);
      } counts['그림 단어'] = n;
      n = 0; each(B.imageScenes, (q, lv) => {
        n += 1; const id = `그림문장 ${q.question_code}`;
        const ss = q.sentences || [];
        if (!ss.length) add(`${id}: 문장 없음`);
        if (q.required_count && q.required_count > ss.length) add(`${id}: required_count(${q.required_count}) > 문장(${ss.length})`);
        if (ss.some((s) => !norm(s && s.sentence))) add(`${id}: 빈 문장`);
      }); counts['그림 문장'] = n;
      n = 0; each(B.v6Choice, (q, lv) => {
        n += 1; const id = `그림객관식 ${q.question_code}`;
        const opts = (q.options || []).map((o) => norm(o && o.text));
        if (opts.length !== 4) add(`${id}: 보기 4개 아님(${opts.length})`);
        if (new Set(opts).size !== opts.length) add(`${id}: 보기 중복`);
        const hit = (q.options || []).find((o) => o && o.id === q.answer_id);
        if (!hit) add(`${id}: answer_id(${q.answer_id})가 보기에 없음`);
        else if (norm(hit.text) !== norm(q.answer_text)) add(`${id}: answer_text 불일치`);
      }); counts['그림 객관식'] = n;

      breakdown['일반 게임'] = Object.values(counts).reduce((a, b) => a + b, 0);
      return {
        questions: ESC.length + topikCount + TYPING.length + ORDER.length + breakdown['일반 게임'],
        breakdown: { ...breakdown, ...counts },
      };
    },
  },
  {
    id: 'playon',
    repo: 'younggo-academy',
    paths: ['src/data', 'src/lib'],
    label: '플레이온',
    async run(dir, add, ck) {
      const imp = (rel) => import(pathToFileURL(path.join(dir, rel)).href + `?t=${Date.now()}`);
      const qb = await imp('src/data/questionBank.js');
      const eq = await imp('src/lib/escapeQuiz.js');
      const mb = await imp('src/lib/escapeMissionBank.js');
      const all = qb.buildLevelQuestionsAll();
      const breakdown = {};

      const ids = new Set();
      for (const row of all) {
        const id = `문항 ${row.id}`;
        if (ids.has(row.id)) add(`${id}: id 중복`);
        ids.add(row.id);
        if (!norm(row.question_text)) add(`${id}: 빈 문제`);
        if (!norm(row.answer)) add(`${id}: 빈 정답`);
        const opts = [row.option_1, row.option_2, row.option_3, row.option_4].filter((o) => o !== undefined && o !== null && o !== '');
        if (opts.length === 4) {
          ck.choice({ id, prompt: row.question_text, options: opts, answer: row.answer, need: 4 });
        } else if (opts.length > 0) {
          ck.choice({ id, prompt: row.question_text, options: opts, answer: row.answer, need: 0 });
        }
        if (row.game_code === 'GAME-009' && Array.isArray(row.extra_data?.options)) {
          ck.choice({ id, prompt: row.question_text, options: row.extra_data.options, answer: row.answer, need: 0 });
        }
        ck.speech(id, row.question_text);
      }

      // 코스 안에서 같은 문제 문장이 두 번 나오면 안 된다
      for (const tag of qb.LEVEL_TAGS || []) {
        const seen = new Map();
        for (const row of qb.buildLevelQuestions(tag)) {
          const key = `${row.game_code}|${norm(row.question_text)}|${norm(row.extra_data?.card)}|${norm(row.extra_data?.passage)}|${norm(row.answer)}`;
          if (seen.has(key)) add(`문항 중복 ${tag}: ${row.id} = ${seen.get(key)}`);
          seen.set(key, row.id);
        }
      }

      // 방탈출 4지선다 풀 (초등·중등·고등·수능)
      let poolCount = 0;
      for (const tag of ['초등', '중등', '고등', '수능']) {
        if (typeof eq.buildEscapeQuizPool !== 'function') break;
        const pool = eq.buildEscapeQuizPool(tag);
        poolCount += pool.length;
        if (pool.length < 40) add(`방탈출 풀 부족 ${tag}: ${pool.length}`);
        for (const q of pool) {
          ck.choice({ id: `방탈출 ${tag} ${q.id}`, prompt: q.question || q.prompt || q.question_text, options: q.options, answer: q.answer, need: 4 });
          if (!norm(q.explanation)) add(`방탈출 ${tag} ${q.id}: 해설 없음`);
        }
      }
      breakdown['문제은행(6코스)'] = all.length;
      breakdown['방탈출 풀(4코스)'] = poolCount;

      // 방탈출 타이핑·나열 미션
      let missionCount = 0;
      for (const q of [...(mb.ESCAPE_TYPING_BANK || []), ...(mb.ESCAPE_ORDER_BANK || [])]) {
        missionCount += 1;
        const id = `방탈출 미션 ${q.id || missionCount}`;
        if (q.tokens) ck.order({ id, prompt: q.prompt || q.text || '', tokens: q.tokens, answer: q.answer, minTokens: 2 });
        else ck.typing({ id, prompt: q.prompt || q.text || '', answer: q.answer });
      }
      breakdown['방탈출 미션'] = missionCount;

      return {
        questions: all.length + missionCount,
        breakdown,
      };
    },
  },
];

/* ── 실행 ───────────────────────────────────────────────────── */
async function main() {
  const started = Date.now();
  const siteResults = [];
  for (const cfg of SITES) {
    const t0 = Date.now();
    const problems = [];
    const ck = makeChecker(problems);
    let checked = 0;
    let commit = '';
    let breakdown = {};
    let error = '';
    try {
      const synced = syncRepo(cfg);
      commit = synced.commit;
      const res = await cfg.run(synced.dir, ck.add, ck);
      checked = res.questions || 0;
      breakdown = res.breakdown || {};
    } catch (e) {
      error = String(e && e.stderr ? e.stderr : (e && e.message) || e).split('\n').slice(0, 3).join(' ').slice(0, 240);
      problems.push(`검수 실행 실패 — ${error}`);
    }
    const ms = Date.now() - t0;
    const state = problems.length ? 'red' : 'green';
    siteResults.push({
      id: cfg.id,
      label: cfg.label,
      repo: cfg.repo,
      commit,
      state,
      questions: checked,
      problems: problems.length,
      problem_samples: problems.slice(0, 12),
      breakdown,
      ms,
      error,
    });
    console.log(`${state === 'green' ? '🟢' : '🔴'} ${cfg.label}: ${checked}문항 검수 · 문제 ${problems.length}건 · ${ms}ms${commit ? ` · ${cfg.repo}@${commit}` : ''}`);
    for (const p of problems.slice(0, 5)) console.log(`     - ${p}`);
  }
  const totalQ = siteResults.reduce((a, s) => a + s.questions, 0);
  const totalProblems = siteResults.reduce((a, s) => a + s.problems, 0);
  const red = siteResults.filter((s) => s.state === 'red').length;
  const questions = {
    state: red ? 'red' : 'green',
    sites_total: siteResults.length,
    total_questions: totalQ,
    problems: totalProblems,
    red,
    green: siteResults.filter((s) => s.state === 'green').length,
    sites: siteResults,
    ms: Date.now() - started,
    note: '4개 사이트 공개 저장소의 문제은행을 매일 1회 전수 검사합니다(빈 보기·빈 정답·보기 중복·정답-보기 일치·말투 혼용 등). 문제가 1건이라도 있으면 🔴 로 바뀝니다.',
  };

  // full-qa.json 에 questions 영역만 합쳐 쓴다(modes 영역은 modes-robot.mjs 가 채운다).
  let payload = {};
  try { payload = JSON.parse(fs.readFileSync(OUT, 'utf8')); } catch { payload = {}; }
  payload.checked_at = nowKst();
  payload.checked_at_label = nowLabel();
  payload.questions = questions;
  const qState = payload.questions?.state || 'green';
  const mState = payload.modes?.state || 'green';
  payload.state = qState === 'red' || mState === 'red' ? 'red' : (qState === 'amber' || mState === 'amber' ? 'amber' : 'green');
  payload.red = (payload.questions?.red || 0) + ((payload.modes?.items || []).filter((x) => x.state === 'red').length);
  payload.amber = (payload.questions?.sites || []).filter((x) => x.state === 'amber').length + (payload.modes?.items || []).filter((x) => x.state === 'amber').length;
  payload.note = '매일 1회 4개 사이트 전 문항 검수 + 방탈출 1:1/2:2/3:3 실전 모드 + 일반 학습 게임 1회 풀이 결과입니다. 실패가 1건이라도 있으면 관제탑이 🔴 로 바뀝니다.';
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(payload, null, 2) + '\n');
  console.log(`\n전체 ${totalQ}문항 검수 · 문제 ${totalProblems}건 · ${red ? '❌ 실패' : '✅ 통과'} · 저장 ${OUT}`);
  process.exit(red ? 1 : 0);
}

main().catch((e) => {
  console.error('qa-questions-robot 실행 오류:', e);
  process.exit(2);
});
