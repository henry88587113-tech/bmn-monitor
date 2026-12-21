#!/usr/bin/env node
/**
 * seed-qa-accounts.mjs — 방탈출 실전 모드 로봇(modes-robot.mjs)·실전 플레이 로봇(play-robot.mjs)이 쓰는
 * 검수 계정을 Firebase Authentication 에 준비한다.
 *
 *   QA_PASSWORD=... BATTLELINGO_ADMIN_PASSWORD=... node robot/seed-qa-accounts.mjs
 *
 * 왜 바뀌었나 (2026-12-21)
 *  - 배틀링고 GitHub 배포판(battlelingo-app-gh)이 Firebase Auth 이메일/비밀번호 로그인으로 바뀌었고,
 *    Firestore 의 옛 평문 비밀번호 보관소 `_Auth` 는 보안 규칙으로 완전히 막혔다(allow read, write: if false).
 *  - 그래서 `_Auth` 문서로는 로그인이 안 된다 — 계정은 Firebase Authentication(identitytoolkit REST, 공개 웹 API 키)에
 *    만들어야 한다(앱 회원가입과 같은 경로).
 *  - 앱 프로필(User 문서)은 로그인한 회원 토큰(idToken)으로만 조회·생성할 수 있다(규칙상 member() 만 허용).
 *
 * 안전
 *  - 비밀번호는 환경변수(QA_PASSWORD · BATTLELINGO_ADMIN_PASSWORD)로만 받는다 — 코드·저장소에 값을 두지 않는다.
 *  - 이미 있는 계정은 덮어쓰지 않는다. 비밀번호가 다르면 실패로 알린다.
 *  - 몇 번을 돌려도 안전하다.
 *  - 이메일 끝이 @test.battlelingo.app 이면 1기기 1계정 제한(deviceGuard) 예외다.
 */
const FS_KEY = process.env.FS_KEY || 'AIzaSyC8pjfIjxip0xc-PY9Dl-HSU4YHv-raXGM';
const FS_PROJECT = 'battlelingo-app-gh';
const FS_BASE = `https://firestore.googleapis.com/v1/projects/${FS_PROJECT}/databases/(default)/documents`;
const IDT = 'https://identitytoolkit.googleapis.com/v1/accounts';
// Firebase 공개 웹 API 키는 Referer 제한이 있다 — 앱이 배포된 사이트를 밝혀 준다.
const SITE_ORIGIN = process.env.ROBOT_GH_BASE || 'https://henry88587113-tech.github.io';

const QA_PASSWORD = process.env.QA_PASSWORD || '';
const ADMIN_EMAIL = process.env.BATTLELINGO_ADMIN_EMAIL || 'admin@battlelingo.app';
const ADMIN_PASSWORD = process.env.BATTLELINGO_ADMIN_PASSWORD || QA_PASSWORD;

// modes-robot.mjs 의 ROOM_MODES 와 같은 규칙: 호스트 1 + 참가자 N + 정원초과 확인용 1개
const QA_ACCOUNTS = [
  ...Array.from({ length: 2 }, (_, i) => `qa-bl-solo-${i + 1}@test.battlelingo.app`),
  ...Array.from({ length: 5 }, (_, i) => `qa-bl-2v2-${i + 1}@test.battlelingo.app`),
  ...Array.from({ length: 7 }, (_, i) => `qa-bl-3v3-${i + 1}@test.battlelingo.app`),
  // 로그인 필수 게이트 검증 스크립트가 쓰는 계정
  'qa-bl-reg-1@test.battlelingo.app',
];
// play-robot.mjs '로그인 안쪽' 검사가 쓰는 운영진 체험 계정(User 문서는 이미 role=admin)
const ADMIN_ACCOUNTS = [ADMIN_EMAIL];

const NOW = new Date().toISOString();
const genId = () => Array.from({ length: 24 }, () => Math.floor(Math.random() * 16).toString(16)).join('');

async function idt(path, body) {
  const r = await fetch(`${IDT}:${path}?key=${FS_KEY}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Referer: `${SITE_ORIGIN}/` },
    body: JSON.stringify(body),
  });
  const json = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, json, err: String(json?.error?.message || '') };
}

/** Firebase Auth 에 이메일/비밀번호 계정을 만든다. 이미 있으면 같은 비밀번호로 로그인되는지만 확인한다. */
async function ensureAuthAccount(email, password) {
  const up = await idt('signUp', { email, password, returnSecureToken: true });
  if (up.ok) return { created: true, idToken: up.json.idToken, uid: up.json.localId };
  if (up.err === 'EMAIL_EXISTS') {
    const si = await idt('signInWithPassword', { email, password, returnSecureToken: true });
    if (si.ok) return { created: false, idToken: si.json.idToken, uid: si.json.localId };
    throw new Error(`Firebase Auth 에 이미 있는데 비밀번호가 다릅니다 (${si.err}) — 덮어쓰지 않았습니다`);
  }
  throw new Error(`Firebase Auth 가입 실패: ${up.err || up.status}`);
}

async function findUserDocByEmail(email, idToken) {
  const q = {
    structuredQuery: {
      from: [{ collectionId: 'User' }],
      where: { fieldFilter: { field: { fieldPath: 'email' }, op: 'EQUAL', value: { stringValue: email } } },
      limit: 1,
    },
  };
  const r = await fetch(`${FS_BASE}:runQuery?key=${FS_KEY}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
    body: JSON.stringify(q),
  });
  if (!r.ok) throw new Error(`User 조회 → ${r.status} ${(await r.text()).slice(0, 120)}`);
  const rows = await r.json().catch(() => []);
  const doc = Array.isArray(rows) ? rows.find((row) => row.document)?.document : null;
  return doc ? (doc.fields?.id?.stringValue || doc.name.split('/').pop()) : null;
}

async function createUserDoc(email, idToken, role) {
  const id = genId();
  const r = await fetch(`${FS_BASE}/User?documentId=${id}&key=${FS_KEY}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
    body: JSON.stringify({
      fields: {
        id: { stringValue: id },
        email: { stringValue: email },
        full_name: { stringValue: email.split('@')[0] },
        role: { stringValue: role },
        language: { stringValue: 'ko' },
        created_date: { stringValue: NOW },
        updated_date: { stringValue: NOW },
        created_by: { nullValue: null },
      },
    }),
  });
  if (!r.ok) throw new Error(`User 문서 생성 → ${r.status} ${(await r.text()).slice(0, 120)}`);
  return id;
}

let created = 0;
let existed = 0;
let failed = 0;
for (const email of [...QA_ACCOUNTS, ...ADMIN_ACCOUNTS]) {
  const isAdmin = ADMIN_ACCOUNTS.includes(email);
  const password = isAdmin ? ADMIN_PASSWORD : QA_PASSWORD;
  try {
    if (!password) throw new Error('환경변수 QA_PASSWORD(관리자 계정은 BATTLELINGO_ADMIN_PASSWORD)가 비어 있습니다');
    const auth = await ensureAuthAccount(email, password);
    const uid = await findUserDocByEmail(email, auth.idToken);
    const userNote = uid ? `User 문서 있음(${uid})` : `User 문서 생성(${await createUserDoc(email, auth.idToken, isAdmin ? 'admin' : 'user')})`;
    if (auth.created) created += 1; else existed += 1;
    console.log(`· ${email} — Firebase Auth ${auth.created ? '생성' : '이미 있음'} · ${userNote}`);
  } catch (e) {
    failed += 1;
    console.error(`✗ ${email} — ${e.message}`);
  }
}
console.log(`\n검수 계정 준비 완료 — 새로 만듦 ${created} · 이미 있음 ${existed} · 실패 ${failed}`);
if (failed) process.exitCode = 1;
