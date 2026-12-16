/**
 * audit-questions.mjs — 4대 사이트 전 문항 '품질·복수정답·모호한 보기' 검수
 *
 *   ① 규칙 검사 100% — 보기 중복·정답 불일치·빈 보기·반의어/유의어 동시 등장·
 *      같은 조사/어미 보기·정답만 유난히 긴 보기·같은 문제 다른 정답 등
 *   ② AI 의미 검사 — younggo-voice-api 의 무료 트랙(Groq → Gemini 폴백)에게
 *      "정답 말고도 자연스러운 보기"를 물어 복수 정답·모호한 보기를 찾는다.
 *      AI가 실패(한도·오류)해도 규칙 검사 결과는 그대로 남는다.
 *
 *   결과: question-audit.json (관제탑 🔍 문항 검수 탭이 읽는다)
 *
 *   실행  node robot/audit-questions.mjs
 *   환경  AUDIT_AI=0            AI 의미 검사 끄기(규칙만)
 *        AUDIT_AI_ALL=1        후보가 아니라 전 문항을 AI 검사(토큰 소모 큼)
 *        AUDIT_AI_MAX=800      AI 검사 최대 문항 수
 *        AUDIT_OUT=...         결과 파일 경로
 *        QA_SRC_DIR=...        4개 사이트를 받아 둘 폴더
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dumpAll } from './dump-questions.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = process.env.AUDIT_OUT || path.join(HERE, '..', 'question-audit.json');
const CACHE = process.env.AUDIT_AI_CACHE || '/workspace/tmp/audit-ai-cache.json';
const AI_URL = process.env.AUDIT_AI_URL || 'https://younggo-voice-api.vercel.app/api/tutor';
const AI_ON = process.env.AUDIT_AI !== '0';
const AI_ALL = process.env.AUDIT_AI_ALL === '1';
const AI_MAX = Number(process.env.AUDIT_AI_MAX || 900);
const AI_BATCH = Number(process.env.AUDIT_AI_BATCH || 20);
const AI_CONC = Number(process.env.AUDIT_AI_CONC || 2);
const AI_PACE_MS = Number(process.env.AUDIT_AI_PACE_MS || 4000);
const SPLIT = process.env.AUDIT_AI_SPLIT !== '0';
const AI_BUDGET_MS = Number(process.env.AUDIT_AI_BUDGET_MS || 4 * 60 * 1000);
const MAX_ITEMS_PER_SITE = Number(process.env.AUDIT_MAX_ITEMS || 160);

const out = (m) => console.log(m);
const nfc = (s) => String(s == null ? '' : s).normalize('NFC');
const norm = (s) => nfc(s).replace(/\s+/g, ' ').trim();
const flat = (s) => nfc(s).toLowerCase().replace(/[\s.,!?;:'"“”‘’`´~…\-–—()[\]{}]/g, '');
const hasKo = (s) => /[가-힣]/.test(String(s || ''));
const stripPunct = (s) => nfc(s).replace(/[.?!。？！"'“”‘’]/g, '').replace(/\s+/g, ' ').trim();

export function nowKstIso() {
  return new Date(Date.now() + 9 * 3600 * 1000).toISOString().replace('Z', '+09:00');
}
function label(iso) {
  const d = new Date(iso);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/* ── 규칙 사전 ─────────────────────────────────────────────── */
const ANTONYM_KO = [
  ['크다', '작다'], ['많다', '적다'], ['길다', '짧다'], ['높다', '낮다'], ['있다', '없다'],
  ['좋아요', '나빠요'], ['좋다', '나쁘다'], ['덥다', '춥다'], ['더워요', '추워요'], ['뜨거워요', '차가워요'],
  ['빨라요', '느려요'], ['빠르다', '느리다'], ['어려워요', '쉬워요'], ['어렵다', '쉽다'],
  ['비싸요', '싸요'], ['비싸다', '싸다'], ['열어요', '닫아요'], ['열다', '닫다'],
  ['사요', '팔아요'], ['사다', '팔다'], ['와요', '가요'], ['오다', '가다'],
  ['웃어요', '울어요'], ['웃다', '울다'], ['앞', '뒤'], ['위', '아래'], ['왼쪽', '오른쪽'],
  ['안', '밖'], ['시작', '끝'], ['처음', '마지막'], ['아침', '저녁'], ['낮', '밤'],
  ['오전', '오후'], ['어제', '내일'], ['많이', '조금'], ['일찍', '늦게'], ['가벼워요', '무거워요'],
  ['무거워요', '가벼워요'], ['새것', '헌것'], ['남자', '여자'], ['아버지', '어머니'], ['엄마', '아빠'],
  ['할아버지', '할머니'], ['형', '동생'], ['맞아요', '틀려요'], ['성공', '실패'], ['타다', '내리다'],
];
const ANTONYM_EN = [
  ['hot', 'cold'], ['big', 'small'], ['large', 'small'], ['tall', 'short'], ['long', 'short'],
  ['fast', 'slow'], ['quick', 'slow'], ['up', 'down'], ['in', 'out'], ['on', 'off'],
  ['open', 'close'], ['buy', 'sell'], ['come', 'go'], ['give', 'take'], ['start', 'end'],
  ['begin', 'finish'], ['happy', 'sad'], ['good', 'bad'], ['new', 'old'], ['young', 'old'],
  ['more', 'less'], ['many', 'few'], ['always', 'never'], ['before', 'after'], ['left', 'right'],
  ['above', 'below'], ['early', 'late'], ['true', 'false'], ['win', 'lose'], ['love', 'hate'],
  ['wet', 'dry'], ['full', 'empty'], ['heavy', 'light'], ['easy', 'hard'], ['rich', 'poor'],
  ['remember', 'forget'], ['push', 'pull'], ['ask', 'answer'],
];
const SYNONYM_KO = [
  ['기뻐요', '즐거워요', '행복해요'], ['예뻐요', '아름다워요'], ['화나요', '짜증나요'],
  ['슬퍼요', '우울해요'], ['조용해요', '고요해요'], ['빠르다', '신속하다'], ['크다', '거대하다'],
];
const SYNONYM_EN = [
  ['big', 'large', 'huge'], ['small', 'tiny', 'little'], ['happy', 'glad', 'joyful'],
  ['sad', 'unhappy', 'sorrowful'], ['fast', 'quick', 'rapid'], ['smart', 'clever', 'bright'],
  ['beautiful', 'pretty', 'lovely'], ['funny', 'fun', 'amusing'], ['begin', 'start'],
  ['end', 'finish'], ['buy', 'purchase'],
];

const KO_PARTICLE = /(을|를|이|가)$/;

/* 조사 짝 — 앞 글자의 받침으로 하나만 정답이 된다 (을/를, 이/가, 은/는, 와/과, 으로/로) */
const PARTICLE_FAMILIES = [['을', '를'], ['이', '가'], ['은', '는'], ['과', '와'], ['으로', '로']];
const hasFinalConsonant = (ch) => {
  const c = String(ch || '').charCodeAt(0);
  return c >= 0xac00 && c <= 0xd7a3 ? (c - 0xac00) % 28 !== 0 : null;
};
/** 빈칸 바로 앞 한글 글자로 기대되는 조사 후보를 돌려준다 */
function expectedParticle(choice) {
  // choice가 '밥을'처럼 명사+조사면 명사 끝 글자로 판단한다
  const m = String(choice || '').match(/^(.*?)(을|를|이|가|은|는|과|와|으로|로)$/);
  if (!m) return null;
  const stem = m[1];
  const last = stem.slice(-1);
  const fin = hasFinalConsonant(last);
  if (fin == null) return null;
  const part = m[2];
  return { last, fin, part };
}

/** 띄어쓰기를 살린 비교용 키(문장부호만 제거) — 맞춤법 문항의 '띄어쓰기 보기'를 중복으로 오인하지 않는다 */
const noPunct = (s) => nfc(s).toLowerCase().replace(/[.?!。？！,;:'"“”‘’`´~…\-–—()[\]{}]/g, '').replace(/\s+/g, ' ').trim();

/** 규칙 검사 — 문항 하나에 대해 적발 목록을 돌려준다 (fail=오류 · warn=복수정답 의심 · info=품질 참고) */
export function checkRules(q, ctx = {}) {
  const found = [];
  const add = (rule, severity, reason, fix) => found.push({ rule, severity, reason, fix });
  const choices = (q.choices || []).map(norm);
  const answer = norm(q.answer);
  const prompt = norm(q.prompt);
  const where = q.id;

  /* 1) 보기 자체의 구조 */
  if (!choices.length) {
    add('보기 없음', 'fail', '보기가 하나도 없습니다.', '보기를 채우세요.');
    return found;
  }
  if (choices.some((c) => !c)) add('빈 보기', 'fail', '비어 있는 보기가 있습니다.', '빈 보기를 실제 보기로 채우세요.');
  const keyed = choices.map(noPunct);
  const dup = new Map();
  for (const k of keyed) dup.set(k, (dup.get(k) || 0) + 1);
  const dupKeys = [...dup.entries()].filter(([k, n]) => k && n > 1);
  if (dupKeys.length) add('보기 중복', 'fail', `같은 보기가 두 번 이상 있습니다(${dupKeys.map(([k]) => k).join(', ')}).`, '중복된 보기를 다른 보기로 교체하세요.');
  if (choices.length !== 4) add('보기 수', 'warn', `보기가 4개가 아니라 ${choices.length}개입니다.`, '4지선다면 보기를 4개로 맞추세요.');

  /* 2) 정답과 보기의 관계 */
  if (!answer) add('정답 미표기', 'fail', '정답이 지정되지 않았습니다.', '정답을 지정하세요.');
  else {
    const ak = noPunct(answer);
    const hits = keyed.filter((k) => k === ak).length;
    if (!hits) {
      const near = choices.find((c) => flat(c) && flat(answer).includes(flat(c)) && flat(c).length >= 2);
      add('정답이 보기에 없음', 'fail', near ? `정답 "${answer}" 이(가) 보기에 없고 비슷한 보기 "${near}" 만 있습니다.` : `정답 "${answer}" 이(가) 보기에 없습니다.`, '정답을 보기 중 하나와 똑같이 맞추세요.');
    } else if (hits > 1) {
      add('정답이 보기에 여러 개', 'fail', `같은 정답이 보기에 ${hits}개 있습니다.`, '보기에서 중복을 없애세요.');
    }
  }

  /* 3) 띄어쓰기만 다른 보기 — 맞춤법 문항이면 정상, 뜻 고르기 문항이면 혼동 */
  const noSpace = choices.map(flat);
  const spaceGroups = new Map();
  for (const k of noSpace) spaceGroups.set(k, (spaceGroups.get(k) || 0) + 1);
  const spaceDup = [...spaceGroups.entries()].filter(([k, n]) => k && n > 1);
  if (spaceDup.length && !dupKeys.length) {
    add('띄어쓰기만 다른 보기', 'info', '띄어쓰기만 다른 보기가 있습니다. 맞춤법(띄어쓰기) 문항이면 정상이지만, 뜻을 고르는 문항이면 두 보기가 같은 뜻입니다.', '뜻을 고르는 문항이면 한 보기를 다른 뜻으로 바꾸세요.');
  }

  const flatChoices = noSpace;
  const exactSet = new Set(keyed);
  const koText = hasKo(choices.join(' '));

  /* 4) 반의어 동시 등장 — 빈칸을 채우는 문항에서 정답의 반대말이 같이 있으면 둘 다 성립할 수 있다 */
  const isBlankType = /_{2,}|\(\s*\)|（\s*）|\[\s*\]/.test(q.prompt || '') || q.game === 'sentence-blank';
  const pairs = koText ? ANTONYM_KO : ANTONYM_EN;
  if (isBlankType && answer) {
    for (const [a, b] of pairs) {
      const fa = flat(a), fb = flat(b);
      if (fa === fb) continue;
      const hasA = flatChoices.includes(fa);
      const hasB = flatChoices.includes(fb);
      const answerIsOne = flat(answer) === fa || flat(answer) === fb;
      if (hasA && hasB && answerIsOne) {
        add('반의어 동시 등장', 'warn', `빈칸 문항인데 정답(${answer})의 반대말(${a === answer || flat(a) === flat(answer) ? b : a})이 보기에 함께 있습니다. 문맥 단서가 없으면 둘 다 성립합니다.`, '문장에 한쪽만 가능한 단서(예: 시간·장소·대상)를 넣거나, 반대말을 다른 보기로 교체하세요.');
        break;
      }
    }
  }

  /* 5) 유의어 동시 등장 */
  for (const group of (koText ? SYNONYM_KO : SYNONYM_EN)) {
    const hit = group.filter((w) => flatChoices.includes(flat(w)));
    if (hit.length >= 2) {
      add('유의어 동시 등장', 'warn', `뜻이 같은 보기(${hit.join(' / ')})가 함께 있습니다. 둘 다 정답이 될 수 있습니다.`, '유의어 중 하나를 뜻이 다른 보기로 교체하세요.');
      break;
    }
  }

  /* 6) 한국어 같은 조사 명사 보기 — 문맥 단서 없으면 모두 성립 (예: 밥을/빵을/물을/과일을) */
  const koShort = choices.every((c) => hasKo(c) && c.length <= 12 && !/\s/.test(c));
  if (koShort) {
    const nouns = choices.filter((c) => KO_PARTICLE.test(c) && c.length >= 2);
    const particles = new Set(nouns.map((c) => (c.match(KO_PARTICLE) || [''])[0]));
    if (nouns.length >= 3 && particles.size === 1) {
      add('같은 조사 명사 보기', 'warn', `같은 조사(${[...particles][0]})가 붙은 명사 보기 ${nouns.length}개 — 빈칸 문맥이 좁지 않으면 모두 정답이 됩니다.`, '보기 중 하나만 어울리도록 문장에 단서를 넣거나, 조사·품사가 다른 보기로 바꾸세요.');
    }
  }

  /* 6-1) 조사 불일치 — 을/를·이/가·은/는은 앞 글자 받침으로 하나만 맞는다 */
  if (/_{2,}/.test(prompt) && hasKo(prompt)) {
    const fam = choices.find((c) => ['을', '를', '이', '가', '은', '는', '과', '와'].includes(c));
    if (fam) {
      const before = prompt.slice(0, prompt.indexOf('___')).slice(-1);
      const fin = hasFinalConsonant(before);
      if (fin !== null) {
        const want = fam === '을' || fam === '를' ? (fin ? '을' : '를')
          : fam === '이' || fam === '가' ? (fin ? '이' : '가')
            : (fin ? '은' : '는');
        if (answer && ['을', '를', '이', '가', '은', '는'].includes(answer) && answer !== want) {
          add('조사 불일치', 'fail', `앞 글자 “${before}” 받침에 맞는 조사는 “${want}”인데 정답이 “${answer}”입니다.`, `정답을 “${want}”로 고치세요.`);
        }
      }
    }
  }

  /* 7) 정답만 유난히 긴 보기 — 정답이 눈에 띄는 품질 문제 */
  if (answer && choices.length >= 4) {
    const others = choices.filter((c) => noPunct(c) !== noPunct(answer)).map((c) => c.length).sort((a, b) => a - b);
    const med = others.length ? others[Math.floor(others.length / 2)] : 0;
    if (med > 0 && answer.length >= Math.max(12, med * 2.2)) {
      add('정답만 긴 보기', 'info', `정답(${answer.length}자)만 다른 보기(보통 ${med}자)보다 훨씬 깁니다. 정답이 눈에 띕니다.`, '보기 길이를 비슷하게 맞추세요.');
    }
  }

  /* 8) 같은 문제에 다른 정답 (한 사이트 안) */
  if (ctx.answerIndex && answer) {
    const key = `${q.site}|${flat(prompt)}|${flatChoices.join('|')}`;
    const prev = ctx.answerIndex.get(key);
    if (prev && flat(prev.answer) !== flat(answer)) {
      add('같은 문제 다른 정답', 'warn', `같은 문제·같은 보기가 "${prev.id}" 에서는 정답 "${prev.answer}" 입니다.`, '두 문항의 정답을 하나로 맞추세요.');
    } else if (!prev) {
      ctx.answerIndex.set(key, { id: where, answer });
    }
  }

  return found;
}

/* ── AI 의미 검사 준비 ─────────────────────────────────────────
 * 1순위: Groq 무료 키(vault 명명 비밀 GROQ_FREE_API_KEY → 셸에서 $GROQ_FREE_API_KEY)
 * 2순위: younggo-voice-api /api/tutor 무료 트랙(키가 없거나 Groq가 막힐 때)
 * 어느 쪽이든 실패하면 규칙 검사 결과만으로 결과를 낸다. */
const GROQ_URL = process.env.AUDIT_GROQ_URL || 'https://api.groq.com/openai/v1/chat/completions';
const GROQ_KEY = process.env.GROQ_FREE_API_KEY || '';
const GROQ_MODEL = process.env.AUDIT_GROQ_MODEL || 'openai/gpt-oss-120b';
const GROQ_MODEL_FALLBACK = process.env.AUDIT_GROQ_MODEL2 || 'openai/gpt-oss-20b';

const AI_SYS = `You audit multiple-choice quiz items for a Korean/English learning game.
For each item decide whether any option BESIDES the keyed answer also fits the blank/question naturally — i.e. multiple correct answers or an ambiguous item.
Method: substitute each option into the blank (or as the reply) and judge grammar AND natural meaning/collocation.
- Judge strict standard grammar first: a form that is ungrammatical or unidiomatic does NOT fit. Examples that do NOT fit: double comparatives like "more heavy"; "Although" before a noun phrase without a clause; a particle that does not match the final consonant (빵를, 빵이).
- Korean spelling variants of the same word (돼요/되요, 시예요/시에요, 춥어요/추워요, 됌/됨) are NOT two correct answers — only the correct spelling counts.
- Korean: judge particle/ending agreement and collocation strictly, but accept what Korean speakers would plausibly say (e.g. 커피를 먹어요 is acceptable). Verbs without object requirements (걷다, 뛰다, 달리다) fit "지하철역까지 ___ 십 분 걸려요"; 타다 needs an object.
- If the item includes a passage (지문), decide from the passage where the blank is.
- Dialogue (가/나): judge whether the reply naturally answers the question.
- Vocabulary/translation/antonym/meaning items: normally only one option is right; do not invent ambiguity.
Return ONLY JSON, one entry per item, in this shape:
{"results":[{"i":1,"fits":["option text that fits", ...],"why":"한국어 25자 이내"}]}
fits must list every option that fits, including the keyed answer. If only the keyed answer fits, list just it.`;

let aiCount = { checked: 0, multi: 0, answerSuspect: 0, failed: 0, throttled: 0, provider: '', model: '', degraded: false };

function hashOf(q) {
  return crypto.createHash('sha1').update([norm(q.prompt), norm(q.passage || ''), (q.choices || []).map(norm).join('|'), norm(q.answer)].join('||')).digest('hex').slice(0, 16);
}
function loadCache() {
  try { return JSON.parse(fs.readFileSync(CACHE, 'utf8')); } catch { return {}; }
}
function saveCache(c) {
  try {
    fs.mkdirSync(path.dirname(CACHE), { recursive: true });
    fs.writeFileSync(CACHE, JSON.stringify(c));
  } catch { /* 캐시는 없어도 된다 */ }
}

/** AI에게 보여 줄 문제 — 지문이 있으면 지문까지 붙이고, 빈칸형은 정답을 지워서 보여 준다 */
function presentPrompt(q) {
  const a = norm(q.answer);
  const blankOut = (s) => {
    const t = norm(s);
    if (a && t && t.includes(a) && (q.game === 'sentence-blank' || /_{2,}/.test(t))) return t.replace(a, '____');
    if (/\*{2,}/.test(t)) return t.replace(/\*{2,}/g, '____');
    return t;
  };
  if (q.game === 'dialogue') return `가: ${norm(q.prompt)}\n나: ____`;
  const p = blankOut(q.prompt);
  const passage = blankOut(q.passage || '');
  if (passage && passage !== p && !p.includes(passage)) return `${passage}\n${p}`;
  return p;
}

/** 미디어(음성·그림)가 있어야 판단할 수 있는 문항은 AI가 볼 수 없다 */
function needsMedia(q) {
  const p = String(q.prompt || '');
  if (flat(p) && flat(p) === flat(q.answer)) return true;
  if (/음성을 듣고|그림에 알맞|그림이 나타내는|사진을 보고/.test(p)) return true;
  if (/image/i.test(String(q.game || ''))) return true;
  return false;
}

function uniqChoices(q) {
  return (q.choices || []).map(norm).filter(Boolean);
}

/** 한글 음절 편집거리(문자 단위) — 표기가 비슷한 보기(맞춤법 변형)를 가려낼 때 쓴다 */
function syllableDistance(a, b) {
  const A = Array.from(String(a || '').replace(/\s/g, ''));
  const B = Array.from(String(b || '').replace(/\s/g, ''));
  if (A.length !== B.length) return 99;
  let d = 0;
  for (let i = 0; i < A.length; i++) if (A[i] !== B[i]) d += 1;
  return d;
}

function sameParticleFamily(a, b) {
  for (const [x, y] of PARTICLE_FAMILIES) if ((a === x && b === y) || (a === y && b === x)) return true;
  return false;
}
/** 한글 한 글자만 다른 표기 변형(돼요/되요, 시예요/시에요, 춥어요/추워요) — 맞춤법 문제라 복수정답이 아니다 */
function hangulVariant(a, b) {
  const A = Array.from(String(a || '').replace(/\s/g, ''));
  const B = Array.from(String(b || '').replace(/\s/g, ''));
  if (!A.length || A.length !== B.length) return false;
  if (!A.every((ch) => hasFinalConsonant(ch) !== null)) return false;
  let diff = 0;
  for (let i = 0; i < A.length; i++) if (A[i] !== B[i]) diff += 1;
  return diff > 0 && diff <= 1;
}

function extractJson(text) {
  const t = String(text || '').replace(/```(?:json)?/gi, '').trim();
  const start = t.indexOf('{');
  const end = t.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try { return JSON.parse(t.slice(start, end + 1)); } catch { /* 배열일 수 있다 */ }
  }
  const s2 = t.indexOf('[');
  const e2 = t.lastIndexOf(']');
  if (s2 >= 0 && e2 > s2) {
    try { return { results: JSON.parse(t.slice(s2, e2 + 1)) }; } catch { return null; }
  }
  return null;
}

async function callGroq(batch, model) {
  const body = {
    model,
    temperature: 0.1,
    max_completion_tokens: 400 + batch.length * 40,
    reasoning_effort: 'low',
    messages: [
      { role: 'system', content: AI_SYS },
      { role: 'user', content: JSON.stringify(batch.map((q, i) => ({ i: i + 1, p: presentPrompt(q), c: uniqChoices(q), a: norm(q.answer) }))) },
    ],
  };
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 60000);
  try {
    const res = await fetch(GROQ_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${GROQ_KEY}` },
      body: JSON.stringify(body), signal: ac.signal,
    });
    if (!res.ok) {
      const t = await res.text().catch(() => '');
      const err = new Error(`HTTP ${res.status} ${t.slice(0, 120)}`);
      err.status = res.status;
      const wait = /try again in ([\d.]+)s/.exec(t);
      if (wait) err.retryAfterMs = Math.ceil(parseFloat(wait[1]) * 1000) + 500;
      throw err;
    }
    const j = await res.json();
    aiCount.provider = 'groq';
    aiCount.model = model;
    return extractJson(j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content);
  } finally {
    clearTimeout(timer);
  }
}

async function callTutor(batch) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 40000);
  try {
    const res = await fetch(AI_URL, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: ac.signal,
      body: JSON.stringify({
        site: 'younggo', tier: 'free', lang: 'ko', outputMode: 'raw', maxTokens: 80 + batch.length * 35,
        systemPrompt: AI_SYS,
        messages: [{ role: 'user', content: JSON.stringify(batch.map((q, i) => ({ i: i + 1, p: presentPrompt(q), c: uniqChoices(q), a: norm(q.answer) }))) }],
      }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const j = await res.json();
    aiCount.provider = aiCount.provider || 'younggo-voice-api';
    aiCount.model = aiCount.model || j.model || '';
    return extractJson(String(j.reply || '') || JSON.stringify(j.data || ''));
  } finally {
    clearTimeout(timer);
  }
}

async function callAi(batch, model) {
  const useModel = model || GROQ_MODEL;
  if (GROQ_KEY) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try { return await callGroq(batch, useModel); } catch (e) {
        const status = e && e.status;
        if (status === 429) {
          const wait = Math.min(30000, Number(e.retryAfterMs || 8000));
          aiCount.throttled += 1;
          await sleep(wait);
          continue;
        }
        if (status === 400 || status === 413 || status === 500 || status === 503) {
          if (GROQ_MODEL_FALLBACK && GROQ_MODEL_FALLBACK !== GROQ_MODEL) {
            try { return await callGroq(batch, GROQ_MODEL_FALLBACK); } catch { /* 아래 tutor */ }
          }
        }
        break;
      }
    }
  }
  return callTutor(batch);
}

/* ── AI 적발 재확인 — '정답 외에 정말 되는가'만 다시 묻는다 (오탐 줄이기) ── */
const VERIFY_SYS = `You are a strict Korean/English quiz proofreader.
For each pair, decide whether the alternative option is ALSO a correct answer for the item.
Rules: spelling mistakes, wrong particles for the final consonant, ungrammatical or unidiomatic forms are NOT correct answers. Only different words/forms that are both grammatically correct AND natural in the given context count.
Return ONLY JSON: {"results":[{"i":1,"yes":0|1,"why":"한국어 20자 이내"}]}`;

async function verifyHits(hits, cache) {
  if (!GROQ_KEY || !hits.length) return hits;
  const out2 = [];
  const groups = [];
  for (let i = 0; i < hits.length; i += 8) groups.push(hits.slice(i, i + 8));
  for (const g of groups) {
    const payload = g.map((h, i) => ({
      i: i + 1,
      q: presentPrompt(h.q),
      choices: uniqChoices(h.q),
      answer: norm(h.q.answer),
      alternative: (h.v.fits || []).filter((f) => flat(f) !== flat(norm(h.q.answer))),
    }));
    let data = null;
    for (let attempt = 0; attempt < 3 && !data; attempt++) {
      try {
        data = await callGroqRaw(VERIFY_SYS, payload, 200 + payload.length * 30);
      } catch (e) {
        if (e && e.status === 429) { await sleep(Math.min(30000, Number(e.retryAfterMs || 8000))); continue; }
        break;
      }
    }
    if (!data || !Array.isArray(data.results)) { out2.push(...g); continue; }
    const yes = new Map();
    for (const it of data.results) {
      const i = Number(it && it.i);
      if (i >= 1 && i <= g.length) yes.set(i, it.yes === 1 || it.yes === true);
    }
    g.forEach((h, k) => {
      const ok2 = yes.get(k + 1);
      if (ok2 === false) { h.v.multi = false; h.v.rejected = true; cache['v' + hashOf(h.q)] = { rejected: true }; return; }
      out2.push(h);
    });
    if (groups.length > 1) await sleep(AI_PACE_MS);
  }
  return out2;
}

async function callGroqRaw(system, batch, maxTokens) {
  if (!GROQ_KEY) throw new Error('no key');
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 60000);
  try {
    const res = await fetch(GROQ_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${GROQ_KEY}` },
      body: JSON.stringify({ model: GROQ_MODEL, temperature: 0, max_completion_tokens: maxTokens, reasoning_effort: 'low', messages: [{ role: 'system', content: system }, { role: 'user', content: JSON.stringify(batch) }] }),
      signal: ac.signal,
    });
    if (!res.ok) {
      const t = await res.text().catch(() => '');
      const err = new Error(`HTTP ${res.status}`);
      err.status = res.status;
      const wait = /try again in ([\d.]+)s/.exec(t);
      if (wait) err.retryAfterMs = Math.ceil(parseFloat(wait[1]) * 1000) + 500;
      throw err;
    }
    const j = await res.json();
    return extractJson(j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content);
  } finally { clearTimeout(timer); }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function aiAudit(questions) {
  const cache = loadCache();
  const todo = [];
  const verdict = new Map();
  const cleanVerdict = (q, v) => {
    const answer = norm(q.answer);
    const ak = flat(answer);
    const extra = (v.fits || []).filter((f) => {
      const k = flat(f);
      if (!k || k === ak || (ak && k.includes(ak)) || (ak && ak.includes(k))) return false;
      if (sameParticleFamily(norm(f), answer) || hangulVariant(norm(f), answer)) return false;
      return (q.choices || []).some((c) => norm(c) === norm(f));
    });
    return { ...v, multi: !!v.multi && extra.length > 0, answerSuspect: !!v.answerSuspect && !extra.length };
  };
  for (const q of questions) {
    const h = hashOf(q);
    if (cache[h]) {
      let v = cleanVerdict(q, cache[h]);
      if (cache['v' + h] && cache['v' + h].rejected) v.multi = false;
      verdict.set(q.__key, v);
      continue;
    }
    todo.push(q);
  }
  out(`🤖 AI 의미 검사: 대상 ${questions.length}문항 · 캐시 ${questions.length - todo.length} · 새로 검사 ${todo.length}`);

  const batches = [];
  for (let i = 0; i < todo.length; i += AI_BATCH) batches.push(todo.slice(i, i + AI_BATCH));
  if (AI_MAX >= 0) batches.splice(AI_MAX);
  let idx = 0;
  const started = Date.now();
  const worker = async () => {
    while (idx < batches.length) {
      if (Date.now() - started > AI_BUDGET_MS) { aiCount.degraded = true; return; }
      const bIndex = idx;
      const b = batches[idx++];
      // 두 모델을 번갈아 쓰면 무료 한도(모델별 분당 토큰)를 나눠 쓸 수 있다
      const useModel = (SPLIT && bIndex % 2 === 1 && GROQ_MODEL_FALLBACK) ? GROQ_MODEL_FALLBACK : GROQ_MODEL;
      let data = null;
      for (let attempt = 0; attempt < 2 && !data; attempt++) {
        try { data = await callAi(b, useModel); } catch (e) { if (attempt) out(`   ⚠️ AI 배치 실패 — ${String(e.message || e).slice(0, 90)}`); }
      }
      if (!data || !Array.isArray(data.results)) { aiCount.failed += 1; aiCount.degraded = true; continue; }
      const byI = new Map();
      for (const it of data.results) {
        const i = Number(it && (it.i ?? it.index));
        if (!(i >= 1 && i <= b.length)) continue;
        const fits = Array.isArray(it.fits) ? it.fits.map(norm).filter(Boolean) : [];
        const answer = norm(b[i - 1].answer);
        const ak = flat(answer);
        const fitsKeys = fits.map(flat);
        const answerIn = fitsKeys.some((f) => f === ak || (ak && f.includes(ak)) || (f && ak.includes(f)));
        const extra = fits.filter((f) => {
          const k = flat(f);
          if (k === ak || (ak && k.includes(ak)) || (ak && ak.includes(k))) return false;
          // 조사 짝(을/를)과 맞춤법 변형은 규칙이 정답을 정한다 — AI가 '둘 다 된다'고 해도 제외
          if (sameParticleFamily(norm(f), answer) || hangulVariant(norm(f), answer)) return false;
          if ((b[i - 1].choices || []).some((c) => norm(c) === norm(f)) === false) return false;
          return true;
        });
        let v = { multi: false, answerSuspect: false, why: norm(it.why || ''), fits: fits.slice(0, 4) };
        if (extra.length) v.multi = true;
        else if (fits.length && !answerIn) v.answerSuspect = true;
        byI.set(i, v);
      }
      b.forEach((q, k) => {
        const v = byI.get(k + 1);
        if (!v) return; // 모델이 빠뜨린 문항은 '판정 없음'
        cache[hashOf(q)] = v;
        verdict.set(q.__key, v);
        aiCount.checked += 1;
        if (v.multi) aiCount.multi += 1;
        if (v.answerSuspect) aiCount.answerSuspect += 1;
      });
      // 중간에 끊겨도 여기까지의 판정은 남긴다
      saveCache(cache);
      // 무료 티어 TPM(분당 토큰) 한도 안에서 천천히 — 한도에 걸리면 callAi가 기다렸다 재시도한다
      if (AI_PACE_MS > 0 && idx < batches.length) await sleep(AI_PACE_MS);
    }
  };
  await Promise.all(Array.from({ length: Math.min(AI_CONC, Math.max(1, batches.length)) }, worker));
  saveCache(cache);
  out(`🤖 AI 의미 검사 완료: ${aiCount.checked}문항 판정 · 복수정답 의심 ${aiCount.multi}건 · 정답 의심 ${aiCount.answerSuspect}건 · 실패 배치 ${aiCount.failed}`);
  return verdict;
}

/* ── 실행 ───────────────────────────────────────────────────── */
function siteWanted(q) {
  if (!AI_ON) return false;
  if (needsMedia(q)) return false;
  if (AI_ALL) return true;
  const p = String(q.prompt || '');
  // 빈칸·대화처럼 '보기를 넣어 봐야' 하는 유형은 전부 AI가 본다
  if (/_{2,}|\(\s*\)|（\s*）|\[\s*\]/.test(p)) return true;
  if (q.game === 'sentence-blank' || q.game === 'dialogue') return true;
  return false;
}

async function main() {
  const t0 = Date.now();
  const dumped = await dumpAll({ log: out });
  const sites = [];

  // 사이트별 규칙 검사
  for (const s of dumped.sites) {
    const ctx = { answerIndex: new Map() };
    const items = [];
    let ruleFail = 0;
    let ruleWarn = 0;
    let ruleInfo = 0;
    const byBank = {};
    for (const q of s.questions) {
      const flags = checkRules(q, ctx);
      const fail = flags.filter((f) => f.severity === 'fail');
      const warn = flags.filter((f) => f.severity === 'warn');
      const info = flags.filter((f) => f.severity === 'info');
      if (fail.length) ruleFail += 1;
      else if (warn.length) ruleWarn += 1;
      if (info.length) ruleInfo += 1;
      byBank[q.bank] = byBank[q.bank] || { total: 0, flagged: 0 };
      byBank[q.bank].total += 1;
      if (fail.length || warn.length) byBank[q.bank].flagged += 1;
      // 목록에는 오류·복수정답 의심만 올리고, 품질 참고(info)만 있는 문항은 세기만 한다
      if (fail.length || warn.length) items.push({ q, flags: [...fail, ...warn] });
    }
    sites.push({ ...s, ruleItems: items, ruleFail, ruleWarn, ruleInfo, byBank });
    out(`🔎 ${s.label}: ${s.questions.length}문항 · 규칙 적발 ${items.length}건 (오류 ${ruleFail} · 복수정답 의심 ${ruleWarn} · 품질 참고 ${ruleInfo})`);
  }

  // AI 의미 검사 대상 고르기 — 규칙 적발 + 위험 유형 (+ 나머지 표본)
  if (AI_ON) {
    const candidates = [];
    for (const s of sites) {
      const flagged = new Set(s.ruleItems.map((it) => it.q));
      s.questions.forEach((q, i) => {
        q.__key = `${s.id}#${i}`;
        q.siteLabel = s.label;
      });
      const wanted = s.questions.filter((q) => !needsMedia(q) && (flagged.has(q) || siteWanted(q)));
      for (const q of wanted) if (flagged.has(q)) q.__ruleFlagged = true;
      const rest = s.questions.filter((q) => !needsMedia(q) && !flagged.has(q) && !siteWanted(q));
      // 나머지에서 사이트별 10% 표본(고정 해시 순서 → 매번 같은 표본)
      const restSample = rest
        .map((q) => ({ q, k: hashOf(q) }))
        .sort((a, b) => (a.k < b.k ? -1 : 1))
        .slice(0, Math.ceil(rest.length * 0.1))
        .map((x) => x.q);
      s.aiTargets = [...wanted, ...restSample];
      candidates.push(...s.aiTargets);
    }
    // 우선순위: 규칙 적발 → 한국어 빈칸 → 빈칸 → 표본. 같은 순위 안에서는 사이트를 번갈아 검사한다.
    const byHash = new Map();
    const pr = (q) => {
      if (q.__ruleFlagged) return 0;
      const ko = /[\uac00-\ud7a3]/.test(String(q.prompt || '')) || /[\uac00-\ud7a3]/.test((q.choices || []).join(''));
      const blank = /_{2,}|\(\s*\)|（\s*）|\[\s*\]/.test(String(q.prompt || '')) || q.game === 'sentence-blank' || q.game === 'dialogue';
      if (ko && blank) return 1;
      if (blank) return 2;
      return 3;
    };
    candidates.sort((a, b) => pr(a) - pr(b) || (hashOf(a) < hashOf(b) ? -1 : 1));
    out(`🤖 AI 검사 대상: ${candidates.length}문항 / 전체 ${sites.reduce((a, s) => a + s.questions.length, 0)}문항`);
    const verdict = await aiAudit(candidates);
    // 1차 적발을 한 번 더 확인 — 오탐(철자 변형·문법 오류를 '둘 다 맞다'고 본 경우)을 걸러낸다
    const rawHits = [];
    for (const s of sites) for (const q of s.aiTargets || []) {
      const v = verdict.get(q.__key);
      if (v && v.multi) rawHits.push({ q, v });
    }
    if (rawHits.length && aiCount.checked > 0) {
      const c2 = loadCache();
      const kept = await verifyHits(rawHits, c2);
      saveCache(c2);
      out(`🤖 AI 재확인: 1차 ${rawHits.length}건 → 통과 ${kept.length}건`);
    }
    for (const s of sites) {
      s.aiChecked = (s.aiTargets || []).filter((q) => verdict.has(q.__key)).length;
      s.aiPending = (s.aiTargets || []).length - s.aiChecked;
      const aiHits = [];
      for (const q of s.aiTargets || []) {
        const v = verdict.get(q.__key);
        if (v && (v.multi || v.answerSuspect)) aiHits.push({ q, v });
      }
      s.aiMulti = aiHits.filter((h) => h.v.multi).length;
      s.aiAnswerSuspect = aiHits.filter((h) => !h.v.multi && h.v.answerSuspect).length;
      // 규칙 적발 + AI 적발을 한 목록으로 합친다
      const merged = new Map();
      for (const it of s.ruleItems) merged.set(it.q.__key, { q: it.q, flags: it.flags.slice(), ai: null });
      for (const it of aiHits) {
        const cur = merged.get(it.q.__key);
        if (cur) cur.ai = it.v;
        else merged.set(it.q.__key, { q: it.q, flags: [], ai: it.v });
      }
      s.items = [...merged.values()];
    }
  } else {
    for (const s of sites) {
      s.aiChecked = 0;
      s.aiMulti = 0;
      s.aiAnswerSuspect = 0;
      s.items = s.ruleItems.map((it) => ({ q: it.q, flags: it.flags, ai: null }));
    }
  }

  /* 결과 JSON */
  const siteSummaries = sites.map((s) => {
    const total = s.questions.length;
    const flagged = s.items.length;
    const passRate = total ? Math.round(((total - s.ruleFail - s.ruleWarn) / total) * 1000) / 10 : 100;
    const items = s.items
      .slice()
      .sort((a, b) => {
        const sev = (x) => (x.flags.some((f) => f.severity === 'fail') ? 0 : x.flags.length ? 1 : x.ai && x.ai.multi ? 2 : 3);
        return sev(a) - sev(b) || (Number(!!a.weak) - Number(!!b.weak));
      })
      .slice(0, MAX_ITEMS_PER_SITE)
      .map((it) => {
        const aiReasons = [];
        let weak = false;
        if (it.ai && it.ai.multi) {
          const extra = (it.ai.fits || []).filter((f) => flat(f) !== flat(norm(it.q.answer)));
          weak = extra.length > 0 && extra.every((f) => syllableDistance(norm(f), norm(it.q.answer)) <= 2);
          aiReasons.push({
            rule: weak ? 'AI 표기·표현 차이(참고)' : 'AI 복수정답 의심',
            severity: 'warn',
            reason: `${it.ai.why || 'AI 판정'}${extra.length ? ` — 함께 성립: ${extra.join(', ')}` : ''}`,
            fix: '문맥 단서를 넣거나, 정답 외에 성립하는 보기를 다른 보기로 교체하세요.',
          });
        } else if (it.ai && it.ai.answerSuspect) {
          const fitsInChoices = (it.ai.fits || []).filter((f) => (it.q.choices || []).some((c) => norm(c) === norm(f)));
          aiReasons.push({
            rule: 'AI 정답 의심',
            severity: 'warn',
            reason: `AI가 표시된 정답 대신 “${(fitsInChoices.length ? fitsInChoices : it.ai.fits || []).join(', ')}” 이(가) 자연스럽다고 봤습니다. ${it.ai.why || ''}`.trim(),
            fix: '표시된 정답이 맞는지 확인하고, 맞다면 보기·문장을 다듬으세요.',
          });
        }
        return {
          id: it.q.id,
          bank: it.q.bank,
          game: it.q.game || '',
          prompt: norm(it.q.prompt).slice(0, 400),
          passage: norm(it.q.passage || '').slice(0, 200),
          choices: (it.q.choices || []).map((c) => norm(c).slice(0, 160)),
          answer: norm(it.q.answer).slice(0, 160),
          source: it.flags.length && it.ai ? 'both' : it.flags.length ? 'rule' : 'ai',
          weak,
          severity: it.flags.some((f) => f.severity === 'fail') ? 'fail' : 'warn',
          reasons: [
            ...it.flags.map((f) => ({ rule: f.rule, severity: f.severity, reason: f.reason, fix: f.fix })),
            ...aiReasons,
          ],
          fix: (it.flags.find((f) => f.fix) || {}).fix || (aiReasons[0] || {}).fix || '',
        };
      });
    return {
      id: s.id,
      label: s.label,
      repo: s.repo,
      commit: s.commit,
      total,
      choice_total: total,
      flagged,
      rule_fail: s.ruleFail,
      rule_warn: s.ruleWarn,
      ai_checked: s.aiChecked || 0,
      ai_multi: s.aiMulti || 0,
      ai_answer_suspect: s.aiAnswerSuspect || 0,
      pass_rate: passRate,
      ai_pending: s.aiPending || 0,
      error: s.error || '',
      by_bank: Object.entries(s.byBank || {})
        .map(([bank, v]) => ({ bank, total: v.total, flagged: v.flagged }))
        .sort((a, b) => b.flagged - a.flagged || b.total - a.total),
      items,
      items_truncated: Math.max(0, s.items.length - items.length),
    };
  });

  const totals = suiteTotals(siteSummaries);
  const checkedAt = nowKstIso();
  const payload = {
    checked_at: checkedAt,
    checked_at_label: label(checkedAt),
    version: 1,
    ai: {
      enabled: AI_ON,
      checked: totals.ai_checked,
      new_this_run: aiCount.checked,
      multi: aiCount.multi,
      answer_suspect: aiCount.answerSuspect,
      failed_batches: aiCount.failed,
      degraded: aiCount.degraded,
      provider: aiCount.provider || (GROQ_KEY ? 'groq' : 'younggo-voice-api'),
      model: aiCount.model || (GROQ_KEY ? GROQ_MODEL : ''),
      note: AI_ON
        ? 'AI가 정답 외 보기도 자연스러운지 판정했습니다. 빈칸·대화·문법 유형은 전부, 나머지는 10% 표본 + 규칙 적발 문항을 검사합니다.'
        : 'AI 의미 검사는 꺼져 있고 규칙 검사만 했습니다.',
    },
    totals,
    sites: siteSummaries,
    note: '규칙 검사는 4개 사이트 전 문항을 100% 검사합니다(보기 중복·정답 불일치·빈 보기·반의어/유의어 동시 등장·같은 조사/어미 보기 등). AI 의미 검사는 복수 정답·모호한 보기를 찾는 참고 판정입니다.',
    ms: Date.now() - t0,
  };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(payload, null, 2) + '\n');
  out(`\n✅ 저장 ${OUT}`);
  out(`전체 ${totals.total}문항 · 적발 ${totals.flagged}건(오류 ${totals.rule_fail} · 의심 ${totals.rule_warn} · AI 복수정답 ${totals.ai_multi}) · 규칙 통과율 ${totals.pass_rate}%`);
  for (const s of siteSummaries) out(`   ${s.label}: ${s.total}문항 · 적발 ${s.flagged}건 · 통과율 ${s.pass_rate}% · AI ${s.ai_checked}문항 검사(복수정답 ${s.ai_multi} · 정답 의심 ${s.ai_answer_suspect})`);
  if (totals.rule_fail > 0) process.exitCode = 1;
}

function suiteTotals(sites) {
  const total = sites.reduce((a, s) => a + s.total, 0);
  const ruleFail = sites.reduce((a, s) => a + s.rule_fail, 0);
  const ruleWarn = sites.reduce((a, s) => a + s.rule_warn, 0);
  const aiMulti = sites.reduce((a, s) => a + s.ai_multi, 0);
  const aiSuspect = sites.reduce((a, s) => a + (s.ai_answer_suspect || 0), 0);
  const flagged = sites.reduce((a, s) => a + s.flagged, 0);
  const denom = total - ruleFail - ruleWarn;
  return {
    total,
    flagged,
    rule_fail: ruleFail,
    rule_warn: ruleWarn,
    ai_multi: aiMulti,
    ai_answer_suspect: aiSuspect,
    ai_checked: sites.reduce((a, s) => a + (s.ai_checked || 0), 0),
    ai_targets: sites.reduce((a, s) => a + ((s.ai_checked || 0) + (s.ai_pending || 0)), 0),
    pass_rate: total ? Math.round((denom / total) * 1000) / 10 : 100,
  };
}

main().catch((e) => {
  console.error('audit-questions 실행 오류:', e);
  process.exit(2);
});
