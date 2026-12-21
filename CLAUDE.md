# AI Chat for Students

## 프로젝트 개요

수업용 AI 채팅 도구. 학생들이 프리미엄 AI 모델(Claude, Gemini, ChatGPT, Solar)을 활용하고, 교사가 채팅 기록을 모니터링. **500명 사용자 / 100명 동시 접속 지원.**

## 기술 스택

- 프론트엔드: React 19 + Vite + Tailwind CSS 4 (포트 4021)
- 백엔드: Express 5 + Turso (libSQL) (포트 4022)
- AI: Claude, Gemini, ChatGPT, Solar 4종 (이미지 생성: Gemini `gemini-nano-banana-2.1` / OpenAI `gpt-image-2.5-flare`)
- 인증: Google OAuth 2.0 + JWT (인증 캐싱 5분 TTL)
- 배포: Vercel (프론트) + Railway (백엔드)

## 아키텍처 주요 패턴

- **인증 캐싱**: `auth.js` — 사용자 DB 조회를 5분 TTL Map 캐시로 (변경 시 `invalidateUserCache()`)
- **API 키 캐싱**: `apiKeys.js` — DB 조회 + 복호화를 5분 TTL 캐시로 (변경 시 `clearKeyCache()`)
- **지수 백오프 재시도**: `retry.js` — 429/5xx/네트워크 에러 시 최대 3회, 비스트리밍 호출만 적용
- **Rate Limiting**: 사용자별 (`req.user?.id || req.ip`), 글로벌 500/min
- **코드 스플리팅**: 교사 페이지 `React.lazy()`, markdown 라이브러리 별도 청크
- **입력 검증**: Zod 스키마 (`validate.js` 미들웨어)
- **세션 폐기**: JWT의 `tv`와 `users.token_version`이 다르면 401. 로그아웃·교사 해제 시 버전을 올린다
- **앱 구성**: `server/app.js`의 `createApp()`. `index.js`는 DB 초기화와 listen만 맡는다
- **보안 분석**: [docs/SECURITY-PII-2026-11.md](docs/SECURITY-PII-2026-11.md)

## 실행 방법

```bash
npm install
npm run dev
```

## 배포 방법

**GitHub에 병합해도 자동으로 배포되지 않는다.** 병합하고 자동 검사가 통과한 뒤, 최신 master에서 명령 하나로 배포한다.

```bash
npm run deploy -- --check   # 준비 상태만 확인
npm run deploy              # 서버와 화면 배포
```

- 순서: 화면을 주소에 연결하지 않고 빌드·검사 → 서버(Railway) 배포·확인 → 화면(Vercel) 전환·확인
- 수업 시간(평일 08:10~16:30)에는 멈춘다. 급하면 `-- --now`
- `railway up`이나 `vercel --prod`를 따로 실행하지 않는다. 순서가 어긋나면 채팅이 막힐 수 있다
- 서버 의존성을 바꾸면 `npm run lock:server`로 `server/package-lock.json`도 갱신해 함께 커밋한다
- Railway 프로젝트 `danggok-ai` / 서비스 `talented-compassion`, Vercel 프로젝트 `danggok-ai`(https://danggok-ai.vercel.app)
- `vercel.json`이 `/api/*`를 Railway 도메인으로 rewrite
- 자세한 내용과 되돌리는 방법: [docs/CI-CD.md](docs/CI-CD.md)

> Render는 사용하지 않음. 과거 Render Blueprint(`render.yaml`)는 제거됨.
> Render 대시보드에 잔존하는 서비스가 있다면 일시정지/삭제해야 알림 메일이 멈춤.

## 코딩 컨벤션

- UI 텍스트: 한국어
- 코드: 영어
- 모듈: ES Modules (import/export)
- 상태관리: Zustand
- 스타일: Tailwind CSS
- 린팅: ESLint (flat config) — `npm run lint`
- 포매팅: Prettier — `npm run format`
- 테스트: Vitest — `npm test`

## CI/CD

### 자동화 파이프라인

- **pre-commit**: Husky + lint-staged (커밋 시 자동 린트/포맷)
- **GitHub Actions**: push/PR to master → Lint → Build → Test → Security Audit
- **배포**: `npm run deploy` (Railway + Vercel, 수동)
- 상세: [docs/CI-CD.md](docs/CI-CD.md)

### 주요 명령어

```bash
npm run lint          # ESLint 검사
npm run lint:fix      # ESLint 자동 수정
npm run format:check  # Prettier 검사
npm run format        # Prettier 자동 수정
npm test              # 전체 테스트
npm run test:client   # 클라이언트 테스트만
npm run test:server   # 서버 테스트만
node scripts/check-env.js  # 환경변수 검증
```

## 변경 이력

상세 변경 이력은 [CHANGELOG.md](CHANGELOG.md) 참조.
