/**
 * merge-play-robot.mjs — 사이트별로 따로(병렬로) 돌린 play-robot 결과를 play-robot.json 하나로 합친다.
 *
 *   node robot/merge-play-robot.mjs <임시폴더> [<출력 play-robot.json>]
 *
 * 임시폴더의 `.play-robot-<site>.json` 을 읽는다. 파일이 없으면(로봇이 죽었으면)
 * 그 사이트를 '실패'로 기록해 관제탑이 옛 초록불을 그대로 보여 주지 않게 한다.
 */
import fs from 'node:fs';
import path from 'node:path';

const dir = process.argv[2] || '.';
const outFile = process.argv[3] || path.join(dir, 'play-robot.json');
const ORDER = ['younggo', 'malmun', 'playon', 'battlelingo'];
const META = {
  younggo: { label: '영고 방탈출', url: 'https://henry88587113-tech.github.io/speak-young-go/#/escape' },
  malmun: { label: '말문클릭 방탈출', url: 'https://henry88587113-tech.github.io/korean-click-flow/#/escape' },
  playon: { label: '플레이온 방탈출', url: 'https://henry88587113-tech.github.io/younggo-academy/#/escape' },
  battlelingo: { label: '배틀링고 방탈출', url: 'https://henry88587113-tech.github.io/battlelingo-app/escape/practice?e2e=1' },
};

const sites = [];
let latest = null;
for (const id of ORDER) {
  const file = path.join(dir, `.play-robot-${id}.json`);
  let site = null;
  let reason = '';
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    site = (j.sites || [])[0] || null;
    if (site && j.checked_at && (!latest || String(j.checked_at) > String(latest))) latest = j.checked_at;
    if (!site) reason = '결과 파일에 사이트 기록이 없음';
  } catch (e) {
    reason = fs.existsSync(file) ? `결과 파일을 읽지 못함(${String(e.message || e).slice(0, 60)})` : '로봇이 결과를 남기지 못하고 끝남';
  }
  if (!site) {
    let logTail = '';
    try { logTail = fs.readFileSync(path.join(dir, `.play-${id}.log`), 'utf8').trim().split('\n').slice(-2).join(' ').slice(0, 160); } catch { /* 로그 없음 */ }
    site = {
      id, label: META[id].label, url: META[id].url,
      state: 'red', ms: 0, total: 1, passed: 0, failed: 1, skipped: 0,
      failures: [{ name: '로봇 실행', detail: `${reason}${logTail ? ` — ${logTail}` : ''}` }],
      cases: [{ name: '로봇 실행', ok: false, detail: reason, state: 'fail' }],
    };
  }
  sites.push(site);
}

const now = new Date(Date.now() + 9 * 3600 * 1000).toISOString();
const payload = {
  checked_at: latest || now,
  checked_at_label: (latest || now).slice(5, 16).replace('T', ' '),
  total: sites.reduce((a, s) => a + (s.total || 0), 0),
  sites_total: sites.length,
  failed: sites.reduce((a, s) => a + (s.failed || 0), 0),
  red: sites.filter((s) => s.state === 'red').length,
  amber: sites.filter((s) => s.state === 'amber').length,
  green: sites.filter((s) => s.state === 'green').length,
  sites,
  note: '실전 플레이 로봇이 4개 사이트를 실제로 열어 코스 선택 → 시작 → 이동 → 문제 풀이 → 오답 잠금 → 새로고침까지 해 본 기록입니다. 실패가 1건이라도 있으면 관제탑이 🔴 로 바뀝니다.',
};
fs.writeFileSync(outFile, JSON.stringify(payload, null, 2) + '\n');
console.log(JSON.stringify({ merged: outFile, green: payload.green, amber: payload.amber, red: payload.red, checked_at: payload.checked_at }));
process.exit(payload.red ? 1 : 0);
