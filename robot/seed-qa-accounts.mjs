#!/usr/bin/env node
/**
 * seed-qa-accounts.mjs — 방탈출 실전 모드 로봇(modes-robot.mjs)이 쓰는 검수 계정을 준비한다.
 *
 *   node robot/seed-qa-accounts.mjs
 *
 * 왜 필요한가
 *  - 2026-12-18부터 배틀링고 방탈출 대회/대결(/escape → 방 만들기 · /escape/room/$code)은 로그인·회원가입이 필수라
 *    게스트로는 방을 만들거나 들어갈 수 없다. 그래서 매일 새벽 로봇도 로그인한 계정으로 방을 만들어야 한다.
 *  - 이 앱(battlelingo-app-gh)의 Firebase Auth 는 이메일/비밀번호 로그인이 꺼져 있다(PASSWORD_LOGIN_DISABLED).
 *    대신 로그인 화면은 Firestore 의 예전 계정 기록(_Auth/{email} = { id, password })과 User 문서로 로그인한다
 *    (운영진 admin@battlelingo.app 도 같은 방식). 그래서 검수 계정도 같은 모양으로 만들어 둔다.
 *  - 이메일 끝이 @test.battlelingo.app 이면 1기기 1계정 제한(deviceGuard) 예외다.
 *  - 몇 번을 돌려도 안전하다 — 이미 있는 계정은 건너뛴다.
 */
const FS_KEY = process.env.FS_KEY || 'AIzaSyC8pjfIjxip0xc-PY9Dl-HSU4YHv-raXGM';
const FS_PROJECT = 'battlelingo-app-gh';
const FS_BASE = `https://firestore.googleapis.com/v1/projects/${FS_PROJECT}/databases/(default)/documents`;
const PASSWORD = process.env.QA_PASSWORD || 'BattleLingo!2026';

// modes-robot.mjs 의 ROOM_MODES 와 같은 규칙: 호스트 1 + 참가자 N + 정원초과 확인용 1개
const ACCOUNTS = [
  ...Array.from({ length: 2 }, (_, i) => `qa-bl-solo-${i + 1}@test.battlelingo.app`),
  ...Array.from({ length: 5 }, (_, i) => `qa-bl-2v2-${i + 1}@test.battlelingo.app`),
  ...Array.from({ length: 7 }, (_, i) => `qa-bl-3v3-${i + 1}@test.battlelingo.app`),
  // 로그인 필수 게이트 검증 스크립트가 쓰는 계정
  'qa-bl-reg-1@test.battlelingo.app',
];

const NOW = new Date().toISOString();
const genId = () => Array.from({ length: 24 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
const enc = (s) => encodeURIComponent(s);

async function getDoc(path) {
  const r = await fetch(`${FS_BASE}/${path}?key=${FS_KEY}`);
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`GET ${path} → ${r.status}`);
  return r.json();
}

async function queryUserByEmail(email) {
  const q = {
    structuredQuery: {
      from: [{ collectionId: 'User' }],
      where: { fieldFilter: { field: { fieldPath: 'email' }, op: 'EQUAL', value: { stringValue: email } } },
      limit: 1,
    },
  };
  const r = await fetch(`${FS_BASE}:runQuery?key=${FS_KEY}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(q),
  });
  const rows = await r.json().catch(() => []);
  const doc = Array.isArray(rows) ? rows.find((row) => row.document)?.document : null;
  return doc ? doc.fields?.id?.stringValue || doc.name.split('/').pop() : null;
}

async function patchDoc(path, fields) {
  const r = await fetch(`${FS_BASE}/${path}?key=${FS_KEY}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fields }),
  });
  if (!r.ok) throw new Error(`PATCH ${path} → ${r.status} ${await r.text()}`);
}

async function ensureAccount(email) {
  const authPath = `_Auth/${enc(email)}`;
  const authDoc = await getDoc(authPath);
  if (authDoc) return '이미 있음';
  const fullName = email.split('@')[0];
  await patchDoc(authPath, {
    id: { stringValue: email },
    password: { stringValue: PASSWORD },
    created_date: { stringValue: NOW },
    updated_date: { stringValue: NOW },
    created_by: { nullValue: null },
  });
  let uid = await queryUserByEmail(email);
  if (!uid) {
    uid = genId();
    await patchDoc(`User/${uid}`, {
      id: { stringValue: uid },
      email: { stringValue: email },
      full_name: { stringValue: fullName },
      role: { stringValue: 'user' },
      language: { stringValue: 'ko' },
      created_date: { stringValue: NOW },
      updated_date: { stringValue: NOW },
      created_by: { nullValue: null },
    });
  }
  return `생성(uid ${uid})`;
}

let created = 0;
let skipped = 0;
for (const email of ACCOUNTS) {
  try {
    const res = await ensureAccount(email);
    if (res.startsWith('생성')) created += 1; else skipped += 1;
    console.log(`· ${email} — ${res}`);
  } catch (e) {
    console.error(`✗ ${email} — ${e.message}`);
    process.exitCode = 1;
  }
}
console.log(`\n검수 계정 준비 완료 — 생성 ${created} · 이미 있음 ${skipped} (비밀번호 ${PASSWORD})`);
