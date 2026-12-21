# CI/CD 파이프라인 가이드

## 아키텍처 개요

```
개발자 로컬        GitHub           배포 플랫폼
─────────────    ───────────────   ──────────────
commit            push/PR
  ↓                 ↓
pre-commit       CI 파이프라인
(Husky)           ├─ Lint
  ├─ ESLint        ├─ Build
  └─ Prettier      ├─ Test
                   └─ Security
```

## 로컬 개발 워크플로우

### 1. 커밋 시 자동 검사 (pre-commit hook)

Husky + lint-staged가 커밋되는 파일만 자동으로 검사합니다:

```bash
git commit -m "기능 추가"
# → lint-staged 실행
#   → *.{js,jsx}: ESLint --fix + Prettier --write
```

### 2. 수동 검사 명령어

```bash
# 린트 검사
npm run lint              # ESLint 전체 검사
npm run lint:fix          # ESLint 자동 수정

# 포매팅 검사
npm run format:check      # Prettier 검사만 (수정 없음)
npm run format            # Prettier 자동 수정

# 테스트
npm run test:client       # 클라이언트 테스트
npm run test:server       # 서버 테스트
npm test                  # 전체 테스트

# 빌드
npm run build             # 프로덕션 빌드

# 환경변수 검증
node scripts/check-env.js # 로컬 .env 검증
```

## GitHub Actions CI 파이프라인

### 트리거 조건

- `master` 브랜치에 push
- `master` 브랜치로의 Pull Request

### 잡 구성

| 잡           | 실행 조건    | 설명                                                                   |
| ------------ | ------------ | ---------------------------------------------------------------------- |
| **lint**     | 항상         | ESLint + Prettier 검사                                                 |
| **build**    | lint 통과 후 | Vite 빌드 + 환경변수 템플릿 검증                                       |
| **test**     | lint 통과 후 | Vitest 단위 테스트 (client + server, 서버는 운영 잠금 파일로 한 번 더) |
| **security** | 항상         | npm audit (high 이상 경고)                                             |

### 파이프라인 흐름

```
push/PR to master
  │
  ├─→ [lint] ──→ [build] ──→ 빌드 아티팩트 업로드
  │
  ├─→ [lint] ──→ [test]
  │
  └─→ [security] (독립 실행)
```

## 배포 프로세스

GitHub에 병합해도 자동으로 배포되지 않습니다. 수업 중에 화면이 바뀌지 않도록 배포할 때를 사람이 정합니다.

```bash
git switch master && git pull
npm run deploy -- --check   # 준비 상태만 확인
npm run deploy              # 배포
```

`scripts/deploy.mjs`가 다음 순서로 진행하고, 어느 단계든 실패하면 멈춥니다.

1. **준비 확인**: 최신 master인지, 자동 검사를 통과했는지, 두 곳에 로그인돼 있는지, 구글 로그인 설정이 Vercel에 있는지 확인
2. **화면 만들기**: 운영 주소에 연결하지 않고 빌드한 뒤 구글 로그인 ID가 들어갔는지 검사
3. **서버 배포**: 올린 뒤 `/api/health`의 `deployment`로 새 서버가 응답하는지 확인
4. **화면 전환**: 운영 주소를 새 화면으로 바꾸고 확인. 확인에 실패하면 이전 화면으로 되돌림

수업 시간(평일 08:10~16:30)에는 시작하지 않습니다. 급하면 `npm run deploy -- --now`를 씁니다.
새 서버가 옛 화면보다 먼저 나가므로, 서버는 바로 전 화면이 보내는 요청도 처리할 수 있어야 합니다.

| 항목     | 화면                          | 서버                                                  |
| -------- | ----------------------------- | ----------------------------------------------------- |
| 플랫폼   | Vercel                        | Railway                                               |
| 프로젝트 | `danggok-ai`                  | `danggok-ai` / 서비스 `talented-compassion`           |
| URL      | https://danggok-ai.vercel.app | https://talented-compassion-production.up.railway.app |

Railway 설정은 저장소가 아니라 서비스 설정에 있습니다. `railway.json`은 2027-01-01부터 읽히지 않아 없앴습니다.

- 빌드: Railpack(`server/package-lock.json`대로 `npm ci`, Node 22는 `server/package.json`의 `engines`)
- 시작 명령: `node index.js`, 비정상 종료 때 다시 시작
- 상태 검사: `/api/health`가 120초 안에 응답해야 새 서버로 교체. 응답하지 않으면 이전 서버가 계속 동작

### 되돌리기

배포가 끝나면 되돌리는 명령이 함께 나옵니다.

- 화면: `npx vercel@69 promote <이전 배포 주소>`
- 서버: Railway 대시보드 → `talented-compassion` → Deployments → 이전 배포 → Rollback
- DB 마이그레이션은 되돌려지지 않으므로, 서버를 되돌리기 전에 설정값을 확인합니다

### 서버 의존성

Railway는 `server/` 폴더만 받아 `server/package-lock.json`대로 설치합니다.

```bash
npm run lock:server              # server/package.json을 바꾼 뒤 실행
npm run lock:server -- --update  # 허용 범위 안에서 최신 버전으로 갱신
npm run lock:server -- --test    # 운영과 같은 버전으로 서버 시험 (CI에서도 실행)
```

## 환경변수 관리

### 필수 환경변수

| 변수                    | 용도                                             | 위치                 |
| ----------------------- | ------------------------------------------------ | -------------------- |
| `PORT`                  | 서버 포트                                        | server/.env          |
| `CLIENT_URL`            | CORS 허용 오리진                                 | server/.env          |
| `ANTHROPIC_API_KEY`     | Claude API                                       | server/.env, Railway |
| `GOOGLE_API_KEY`        | Gemini API                                       | server/.env, Railway |
| `OPENAI_API_KEY`        | ChatGPT API                                      | server/.env, Railway |
| `UPSTAGE_API_KEY`       | Solar API                                        | server/.env, Railway |
| `GOOGLE_CLIENT_ID`      | OAuth 로그인                                     | server/.env, Railway |
| `GOOGLE_CLIENT_SECRET`  | OAuth 로그인                                     | server/.env, Railway |
| `VITE_GOOGLE_CLIENT_ID` | 화면의 로그인 버튼(`GOOGLE_CLIENT_ID`와 같은 값) | client/.env, Vercel  |
| `JWT_SECRET`            | 토큰 서명                                        | server/.env, Railway |
| `TEACHER_EMAILS`        | 교사 권한 이메일                                 | server/.env, Railway |

### 검증

```bash
# 로컬 환경변수 검증
node scripts/check-env.js

# CI에서 .env.example 템플릿 검증
node scripts/check-env.js --ci
```

## 도구 설정

### ESLint (eslint.config.js)

- Flat config 형식 (ESLint 9+)
- 서버: Node.js globals
- 클라이언트: React Hooks + React Refresh 플러그인
- 미사용 변수: `_` 접두사 허용

### Prettier (.prettierrc)

- 세미콜론: 사용
- 따옴표: 작은따옴표
- 들여쓰기: 2칸
- 줄 폭: 100자

### Vitest

- 클라이언트: jsdom 환경, @testing-library/jest-dom
- 서버: Node.js 환경
- 커버리지: text + lcov

## 트러블슈팅

### Husky hook이 실행되지 않을 때

```bash
npx husky
chmod +x .husky/pre-commit
```

### ESLint 오류가 너무 많을 때

```bash
# 자동 수정 가능한 것만 먼저 처리
npm run lint:fix
```

### 배포가 중간에 멈췄을 때

메시지에 나온 원인을 고친 뒤 `npm run deploy`를 다시 실행합니다. 화면 전환 전에 멈췄다면 학생이 보는 화면은 바뀌지 않았습니다.

- Railway 로그인: `railway login --browserless`
- Vercel 로그인: `npx vercel login`
