/**
 * dump-questions.mjs — 4대 사이트의 객관식(보기 있는) 문항을 하나의 모양으로 뽑아낸다.
 *
 *   audit-questions.mjs(품질 검수)가 이 모듈을 쓴다.
 *   저장소는 qa-questions-robot.mjs 와 같은 방식으로 얕게(sparse) 받아 온다.
 *
 *   레코드 모양
 *     { site, siteLabel, bank, id, prompt, passage, choices[], answer, lang }
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const SRC_ROOT = process.env.QA_SRC_DIR || '/workspace/tmp/qa-src';
const GH = 'https://github.com/henry88587113-tech';

const norm = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();

function git(args, cwd) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120000 }).trim();
}

export function syncRepo(cfg) {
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
  const at = git(['log', '-1', '--format=%cI'], dir);
  return { dir, commit, at };
}

/* ── 사이트별 추출 ─────────────────────────────────────────── */

const SITES = [
  {
    id: 'battlelingo',
    repo: 'battlelingo-app',
    label: '배틀링고',
    paths: ['src/lib'],
    async dump(dir, push) {
      const imp = (rel) => import(pathToFileURL(path.join(dir, rel)).href + `?t=${Date.now()}`);
      const ko = await imp('src/lib/questionBank.js');
      const en = await imp('src/lib/englishBank.js');
      const enb = await imp('src/lib/englishBeginnerBank.js');
      const banks = [
        ['QUESTION_BANK', ko.QUESTION_BANK || [], 'ko'],
        ['TOPIK_BANK', ko.TOPIK_BANK || [], 'ko'],
        ['ENGLISH_BANK', en.ENGLISH_BANK || [], 'en'],
        ['ENGLISH_BEGINNER_BANK', enb.ENGLISH_BEGINNER_BANK || [], 'en'],
      ];
      for (const [bank, list, lang] of banks) {
        list.forEach((q, i) => {
          const choices = Array.isArray(q.choices) ? q.choices : null;
          if (!choices || choices.length < 2) return;
          push({
            bank,
            lang: q.language || lang,
            id: `${bank}#${i + 1}${q.id ? `(${q.id})` : ''}`,
            prompt: q.prompt || '',
            passage: q.passage || '',
            choices,
            answer: typeof q.answer === 'string' ? q.answer : '',
            game: q.game_type || '',
            level: q.difficulty || '',
          });
        });
      }
    },
  },
  {
    id: 'younggo',
    repo: 'speak-young-go',
    label: '영고',
    paths: ['src/lib'],
    async dump(dir, push) {
      const imp = (rel) => import(pathToFileURL(path.join(dir, rel)).href + `?t=${Date.now()}`);
      const esc = await imp('src/lib/escapeQuestionBank.js');
      const gd = await imp('src/lib/gameData.js');
      (esc.ESCAPE_QUESTION_BANK || []).forEach((q) => {
        if (!Array.isArray(q.options) || q.options.length < 2) return;
        push({
          bank: '방탈출', lang: 'en', id: `방탈출 ${q.id}`, prompt: q.prompt || '', passage: '',
          choices: q.options, answer: q.answer || '', level: q.level || '', game: 'escape',
        });
      });
      (gd.FILL_BLANKS || []).forEach((q) => {
        if (!Array.isArray(q.options) || q.options.length < 2) return;
        push({
          bank: '빈칸', lang: 'en', id: `빈칸 ${q.question_id}`, prompt: q.sentence || '', passage: '',
          choices: q.options, answer: q.answer || '', level: q.level || '', game: 'fill-blank',
        });
      });
      for (const [part, list] of Object.entries(gd.LEVEL_TEST_QUESTIONS || {})) {
        (list || []).forEach((q, i) => {
          if (!Array.isArray(q.options) || q.options.length < 2) return;
          push({
            bank: `레벨테스트 ${part}`, lang: 'en', id: `레벨테스트 ${part}#${i + 1}`, prompt: q.question || '', passage: '',
            choices: q.options, answer: q.answer || '', game: 'level-test',
          });
        });
      }
    },
  },
  {
    id: 'malmun',
    repo: 'korean-click-flow',
    label: '말문클릭',
    paths: ['src/data', 'src/lib', 'src/api/content'],
    async dump(dir, push) {
      const imp = (rel) => import(pathToFileURL(path.join(dir, rel)).href + `?t=${Date.now()}`);
      const esc = await imp('src/data/koreanEscapeQuestions.js');
      const topik = await imp('src/data/koreanTopikQuestions.js');
      const banks = JSON.parse(fs.readFileSync(path.join(dir, 'src/api/content/banks.json'), 'utf8'));

      (esc.KOREAN_ESCAPE_QUESTIONS || []).forEach((q) => {
        if (!Array.isArray(q.options) || q.options.length < 2) return;
        push({
          bank: '방탈출', lang: 'ko', id: `방탈출 ${q.id}`, prompt: q.q || '', passage: '',
          choices: q.options, answer: q.answer || '', level: q.level || '', game: 'escape',
        });
      });
      for (const byType of Object.values(topik.TOPIK_QUESTIONS || {})) {
        for (const [type, list] of Object.entries(byType || {})) {
          if (type === 'order') continue;
          (list || []).forEach((q) => {
            if (!Array.isArray(q.options) || q.options.length < 2) return;
            push({
              bank: 'TOPIK', lang: 'ko', id: `TOPIK ${q.id}`, prompt: q.question || '', passage: q.passage || '',
              choices: q.options, answer: q.answer || '', game: `topik-${type}`,
            });
          });
        }
      }
      const each = (obj, fn) => { for (const [k, list] of Object.entries(obj || {})) (list || []).forEach((q) => fn(q, k)); };
      each(banks.sentences, (q) => {
        const choices = [q.key, ...(q.wrongs || [])].filter((x) => x != null && x !== '');
        if (choices.length < 2) return;
        push({
          bank: '문장(빈칸)', lang: 'ko', id: `문장 ${q.code}`, prompt: q.sentence || '', passage: `뜻: ${q.meaning || ''}`,
          choices, answer: q.key || '', game: 'sentence-blank',
        });
      });
      for (const ex of banks.exams || []) {
        for (const q of ex.questions || []) {
          if (!Array.isArray(q.options) || q.options.length < 2) continue;
          push({
            bank: '모의고사', lang: 'ko', id: `모의고사 ${ex.id} ${q.no}번`, prompt: q.prompt || '', passage: '',
            choices: q.options, answer: q.options[(Number(q.answer) || 0) - 1] || '', game: 'exam',
          });
        }
      }
      each(banks.dialogues, (q) => {
        if (!Array.isArray(q.options) || q.options.length < 2) return;
        // 게임은 섞기 전 첫 번째 보기(options[0])를 정답으로 채점한다(tikitakaAnswers).
        push({
          bank: '대화 응답', lang: 'ko', id: `대화 ${norm(q.question).slice(0, 24)}`, prompt: q.question || '', passage: '',
          choices: q.options, answer: norm(q.options[0]), game: 'dialogue',
        });
      });
      each(banks.v6Choice, (q) => {
        const choices = (q.options || []).map((o) => norm(o && o.text));
        if (choices.length < 2) return;
        const hit = (q.options || []).find((o) => o && o.id === q.answer_id);
        push({
          bank: '그림 객관식', lang: 'ko', id: `그림객관식 ${q.question_code}`, prompt: q.question || q.prompt || '(그림을 보고 알맞은 것을 고르세요)', passage: '',
          choices, answer: hit ? norm(hit.text) : norm(q.answer_text), game: 'image-choice',
        });
      });
    },
  },
  {
    id: 'playon',
    repo: 'younggo-academy',
    label: '플레이온',
    paths: ['src/data', 'src/lib'],
    async dump(dir, push) {
      const imp = (rel) => import(pathToFileURL(path.join(dir, rel)).href + `?t=${Date.now()}`);
      const qb = await imp('src/data/questionBank.js');
      const rows = typeof qb.buildLevelQuestionsAll === 'function' ? qb.buildLevelQuestionsAll() : [];
      const seen = new Set();
      for (const row of rows) {
        let choices = [row.option_1, row.option_2, row.option_3, row.option_4].filter((o) => o !== undefined && o !== null && o !== '');
        if (choices.length < 2 && row.game_code === 'GAME-009' && Array.isArray(row.extra_data?.options)) {
          choices = row.extra_data.options.map((o) => (typeof o === 'string' ? o : o && o.text)).filter((o) => o != null && o !== '');
        }
        if (choices.length < 2) continue;
        const key = `${norm(row.question_text)}|${choices.map(norm).join('|')}`;
        if (seen.has(key)) continue;
        seen.add(key);
        push({
          bank: row.game_code || '문제은행', lang: /[가-힣]/.test(String(row.question_text || '')) ? 'ko' : 'en',
          id: `문항 ${row.id}`, prompt: row.question_text || '', passage: row.extra_data?.passage || '',
          choices, answer: norm(row.answer), level: row.level_tag || row.level || '', game: row.game_code || '',
        });
      }
    },
  },
];

/** 4개 사이트 전부 → { sites:[{id,label,repo,commit,at,questions:[...]}], } */
export async function dumpAll({ log = () => {} } = {}) {
  const out = [];
  for (const cfg of SITES) {
    const t0 = Date.now();
    const questions = [];
    let commit = '';
    let at = '';
    let error = '';
    try {
      const synced = syncRepo(cfg);
      commit = synced.commit;
      at = synced.at;
      await cfg.dump(synced.dir, (q) => questions.push({ site: cfg.id, siteLabel: cfg.label, ...q }));
    } catch (e) {
      error = String((e && e.stderr) || (e && e.message) || e).split('\n').slice(0, 2).join(' ').slice(0, 200);
      log(`⚠️ ${cfg.label} 문항 추출 실패 — ${error}`);
    }
    log(`📦 ${cfg.label}: 객관식 ${questions.length}문항 (${cfg.repo}@${commit || '-'}) ${Date.now() - t0}ms`);
    out.push({ id: cfg.id, label: cfg.label, repo: cfg.repo, commit, at, questions, error });
  }
  return { sites: out };
}
