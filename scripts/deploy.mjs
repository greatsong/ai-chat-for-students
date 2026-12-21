/**
 * 운영 배포 (서버 Railway + 화면 Vercel)
 *
 * 사용법:
 *   npm run deploy              # 전체 배포
 *   npm run deploy -- --check   # 배포하지 않고 준비 상태만 확인
 *   npm run deploy -- --now     # 수업 시간에도 배포
 *
 * 순서: 준비 확인 → 화면을 주소에 연결하지 않고 빌드·검사 → 서버 배포·확인 → 화면 전환·확인
 * 화면 전환 전에 실패하면 학생이 보는 화면은 그대로다. 전환 뒤 확인에 실패하면 이전 화면으로 되돌린다.
 */
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REPO = 'greatsong/ai-chat-for-students';
const SITE = 'https://danggok-ai.vercel.app';
// 프로젝트 ID는 비밀값이 아니다. 접근 권한은 각 CLI의 로그인에 있다.
const RAILWAY = [
  ...['--project', '59b512ff-e30e-44b3-8d7c-ef521e79f673'],
  ...['--environment', 'production'],
  ...['--service', 'talented-compassion'],
];
const VERCEL_ENV = {
  VERCEL_ORG_ID: 'team_dngX2vLq6ubG8b4qojdzVFL4',
  VERCEL_PROJECT_ID: 'prj_b1AyrhAXjZ7ofnoRn8BtU7SCCUGT',
};
const CLIENT_ID = /\d+-[a-z0-9]+\.apps\.googleusercontent\.com/;
const ENTRY = /assets\/index-[\w-]+\.js/;

const args = new Set(process.argv.slice(2));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const step = (msg) => console.log(`\n▶ ${msg}`);
const ok = (msg) => console.log(`  ✓ ${msg}`);

class DeployError extends Error {}
const fail = (msg) => {
  throw new DeployError(msg);
};

function run(cmd, cmdArgs, { env = {}, allowFail = false } = {}) {
  const r = spawnSync(cmd, cmdArgs, {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 64 * 1024 * 1024,
  });
  if (r.error) fail(`${cmd} 명령을 실행할 수 없습니다: ${r.error.message}`);
  if (r.status !== 0 && !allowFail) {
    const tail = `${r.stdout}\n${r.stderr}`.trim().split('\n').slice(-15).join('\n');
    fail(`${cmd} ${cmdArgs.slice(0, 3).join(' ')} 실패\n${tail}`);
  }
  return r;
}
const git = (...a) => run('git', a).stdout.trim();
const vercel = (a, opts) => run('npx', ['--yes', 'vercel@69', ...a], { env: VERCEL_ENV, ...opts });
const latestServer = () =>
  JSON.parse(
    run('railway', ['deployment', 'list', ...RAILWAY, '--limit', '1', '--json']).stdout,
  )[0];

/** 수업일(월~금) 08:10~16:30, 한국 시간 */
function isSchoolHours(date = new Date()) {
  const kst = new Date(date.getTime() + 9 * 60 * 60 * 1000);
  const minutes = kst.getUTCHours() * 60 + kst.getUTCMinutes();
  const weekday = kst.getUTCDay() >= 1 && kst.getUTCDay() <= 5;
  return weekday && minutes >= 8 * 60 + 10 && minutes < 16 * 60 + 30;
}

async function fetchText(url) {
  const res = await fetch(url, {
    headers: { 'Cache-Control': 'no-cache' },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`${url} ${res.status}`);
  return res.text();
}

async function waitFor(label, check, { tries = 24, delay = 5000 } = {}) {
  let last = '';
  for (let i = 0; i < tries; i++) {
    try {
      const value = await check();
      if (value) return value;
    } catch (e) {
      if (e instanceof DeployError) throw e;
      last = e.message;
    }
    await sleep(delay);
  }
  return fail(`${label} 확인 시간이 지났습니다. ${last}`);
}

function preflight() {
  step('준비 확인');
  if (git('status', '--porcelain')) fail('커밋하지 않은 변경이 있습니다.');
  run('git', ['fetch', '-q', 'origin', 'master']);
  const sha = git('rev-parse', 'HEAD');
  if (sha !== git('rev-parse', 'origin/master')) {
    fail('지금 폴더가 최신 origin/master가 아닙니다. 병합된 코드만 배포합니다.');
  }
  ok(`최신 master ${sha.slice(0, 7)}`);

  const checks = JSON.parse(
    run('gh', ['api', `repos/${REPO}/commits/${sha}/check-runs`]).stdout,
  ).check_runs;
  const notPassed = checks.filter((c) => c.conclusion !== 'success').map((c) => c.name);
  if (checks.length === 0) fail('자동 검사 결과가 아직 없습니다.');
  if (notPassed.length) fail(`통과하지 않은 자동 검사: ${notPassed.join(', ')}`);
  ok(`자동 검사 ${checks.length}개 통과`);

  if (run('railway', ['whoami'], { allowFail: true }).status !== 0) {
    fail('Railway 로그인이 필요합니다: railway login --browserless');
  }
  if (vercel(['whoami'], { allowFail: true }).status !== 0) {
    fail('Vercel 로그인이 필요합니다: npx vercel login');
  }
  ok('Railway·Vercel 로그인');

  const { envs } = JSON.parse(vercel(['env', 'ls', 'production', '--json']).stdout);
  if (!envs.some((e) => e.key === 'VITE_GOOGLE_CLIENT_ID')) {
    fail('Vercel에 VITE_GOOGLE_CLIENT_ID가 없습니다. 이대로 배포하면 로그인이 안 됩니다.');
  }
  ok('구글 로그인 설정');
  return sha;
}

function buildClient() {
  step('화면 만들기 (아직 학생에게 보이지 않음)');
  const { stdout, stderr } = vercel(['deploy', '--prod', '--skip-domain', '--force', '--yes']);
  const url = `${stdout}\n${stderr}`.match(
    /https:\/\/danggok-[a-z0-9]+-greatsongs-projects\.vercel\.app/,
  )?.[0];
  if (!url) fail('새 화면의 주소를 찾지 못했습니다.');

  const page = (path) => vercel(['curl', `${url}${path}`]).stdout;
  const entry = page('/').match(ENTRY)?.[0];
  if (!entry) fail('새 화면의 시작 파일을 찾지 못했습니다.');
  if (!CLIENT_ID.test(page(`/${entry}`))) fail('새 화면에 구글 로그인 ID가 없습니다.');
  ok(`${url} (구글 로그인 ID 있음)`);
  return { url, entry };
}

async function deployServer(sha) {
  step('서버 배포');
  const before = latestServer();
  run('railway', [
    ...['up', 'server', '--path-as-root', '--ci', ...RAILWAY],
    ...['--message', `master ${sha.slice(0, 7)}`],
  ]);
  const id = await waitFor('서버 배포', () => {
    const now = latestServer();
    if (now.id === before.id) return null;
    if (['FAILED', 'CRASHED'].includes(now.status)) fail(`서버 배포 실패 (${now.id})`);
    return now.status === 'SUCCESS' ? now.id : null;
  });
  // 학생이 쓰는 주소를 거쳐, 지금 응답하는 서버가 방금 올린 것인지 확인한다.
  await waitFor('새 서버 응답', async () => {
    const health = JSON.parse(await fetchText(`${SITE}/api/health`));
    return health.status === 'ok' && health.deployment === id;
  });
  ok(`새 서버 응답 확인 (${id})`);
  return before.id;
}

async function switchClient({ url, entry }) {
  step('화면 전환');
  const previous = JSON.parse(vercel(['inspect', new URL(SITE).host, '--json']).stdout).url;
  vercel(['promote', url, '--yes']);
  try {
    await waitFor('새 화면', async () => {
      const live = (await fetchText(`${SITE}/?deploy=${Date.now()}`)).match(ENTRY)?.[0];
      return live === entry && CLIENT_ID.test(await fetchText(`${SITE}/${entry}`));
    });
  } catch (e) {
    vercel(['promote', previous, '--yes']);
    fail(`${e.message}\n이전 화면(${previous})으로 되돌렸습니다.`);
  }
  ok(`${SITE} 전환 확인`);
  return previous;
}

async function main() {
  const sha = preflight();
  if (args.has('--check')) {
    console.log('\n준비가 됐습니다. 배포는 하지 않았습니다.');
    return;
  }
  if (isSchoolHours() && !args.has('--now')) {
    fail('수업 시간(평일 08:10~16:30)입니다. 급하면 --now를 붙여 실행하세요.');
  }
  const client = buildClient();
  const oldServer = await deployServer(sha);
  const oldClient = await switchClient(client);
  console.log(`
배포가 끝났습니다 (master ${sha.slice(0, 7)}).
되돌릴 때:
  화면  npx vercel@69 promote ${oldClient}
  서버  Railway 대시보드 → talented-compassion → Deployments → ${oldServer} → Rollback`);
}

main().catch((e) => {
  console.error(`\n✗ ${e instanceof DeployError ? e.message : e.stack}`);
  process.exit(1);
});
