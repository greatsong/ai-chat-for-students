/**
 * server/package-lock.json 관리
 *
 * Railway는 server/ 폴더만 올려 빌드하므로 루트 잠금 파일을 쓰지 못한다. 서버 전용 잠금 파일이 없으면
 * 배포할 때마다 그 순간의 최신 버전을 받아, 시험하지 않은 버전이 올라가거나 빌드가 실패할 수 있다.
 *
 *   npm run lock:server              # server/package.json을 바꾼 뒤 실행
 *   npm run lock:server -- --update  # 허용 범위 안에서 최신 버전으로 갱신
 *   npm run lock:server -- --test    # 잠금 파일대로 설치해 서버 시험 (CI)
 */
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SERVER = join(ROOT, 'server');
const LOCK = 'package-lock.json';
const args = new Set(process.argv.slice(2));

// 워크스페이스 안에서는 npm이 루트 잠금 파일을 고치므로 저장소 밖에서 실행한다.
const work = mkdtempSync(join(tmpdir(), 'danggok-lock-'));
const dir = join(work, 'server');

function run(cmd, cmdArgs) {
  const r = spawnSync(cmd, cmdArgs, { cwd: dir, stdio: 'inherit' });
  if (r.status !== 0) throw new Error(`${cmd} ${cmdArgs.join(' ')} 실패`);
}

try {
  if (args.has('--test')) {
    const skip = [join(SERVER, 'node_modules'), join(SERVER, 'uploads'), join(SERVER, '.env')];
    cpSync(SERVER, dir, { recursive: true, filter: (src) => !skip.includes(src) });
    for (const name of ['scripts', 'shared', '.env.example']) {
      cpSync(join(ROOT, name), join(work, name), { recursive: true });
    }
    run('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund']);
    run('npx', ['vitest', 'run', '--reporter=dot', '--silent']);
  } else {
    cpSync(join(SERVER, 'package.json'), join(dir, 'package.json'));
    if (!args.has('--update') && existsSync(join(SERVER, LOCK))) {
      cpSync(join(SERVER, LOCK), join(dir, LOCK));
    }
    run('npm', ['install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund']);
    cpSync(join(dir, LOCK), join(SERVER, LOCK));
    console.log('server/package-lock.json을 갱신했습니다.');
  }
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  rmSync(work, { recursive: true, force: true });
}
