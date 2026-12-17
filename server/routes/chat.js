import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { authenticate, requireActive } from '../middleware/auth.js';
import { validate, chatSchema } from '../middleware/validate.js';
import { queryOne, queryAll, run, getSetting, markStaffConversation } from '../db/database.js';
import crypto from 'crypto';
import { PROVIDERS } from '../utils/shared.js';
import { fetchUrlsFromMessage } from '../utils/fetchUrl.js';
import { trimHistoryByTokens, estimateTokens } from '../utils/tokenEstimator.js';
import { kstDate } from '../utils/date.js';
import { applyAttachmentPolicy } from '../utils/attachmentPolicy.js';
import { summarizeMessages } from '../utils/summarizer.js';
import { sampleLargeTextFiles, buildSamplingNotice } from '../utils/largeFileSampler.js';
import { isCodeExecutionEnabled } from '../utils/codeExecutionGate.js';
import { checkModelAccess, resolveEffectiveModel } from '../utils/modelAccess.js';
import { buildBaseSystemPrompt } from '../utils/safetyPrompt.js';

// 프로바이더 모듈 임포트
import * as claude from '../providers/claude.js';
import * as gemini from '../providers/gemini.js';
import * as openai from '../providers/openai.js';
import * as solar from '../providers/solar.js';

const router = Router();

/** 채팅 사용량을 한 번에 더한다. 같은 날·같은 프로바이더 행이 있으면 누적한다. */
async function recordUsage(userId, date, provider, inputTokens, outputTokens) {
  await run(
    `INSERT INTO usage_daily (id, user_id, date, provider, input_tokens, output_tokens, request_count)
     VALUES (?, ?, ?, ?, ?, ?, 1)
     ON CONFLICT(user_id, date, provider) DO UPDATE SET
       input_tokens = input_tokens + excluded.input_tokens,
       output_tokens = output_tokens + excluded.output_tokens,
       request_count = request_count + 1`,
    [crypto.randomUUID(), userId, date, provider, inputTokens || 0, outputTokens || 0],
  );
}

const providers = { claude, gemini, openai, solar };

// AI 컨텍스트에 전달할 최대 메시지 수
const MAX_HISTORY_MESSAGES = 50;

// 채팅 Rate Limiting — 인증 후 적용되므로 req.user.id 사용 가능
const chatLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  validate: false,
  keyGenerator: (req) => req.user?.id || req.ip,
  message: { error: '채팅 요청이 너무 많습니다. 잠시 후 다시 시도해주세요.' },
});

// POST /api/chat
router.post(
  '/',
  authenticate,
  requireActive,
  chatLimiter,
  validate(chatSchema),
  async (req, res) => {
    const {
      conversationId,
      message,
      provider = 'claude',
      model,
      files,
      web_search = false,
      code_execution = false,
    } = req.body;
    const userId = req.user.id;

    try {
      // 1. 프로바이더 활성화 확인
      const enabledProviders = (await getSetting('enabled_providers')) || ['claude'];
      if (!enabledProviders.includes(provider)) {
        return res
          .status(400)
          .json({ error: `${provider}는 현재 비활성화된 AI 프로바이더입니다.` });
      }

      // 2. 프로바이더 모듈 확인
      const providerModule = providers[provider];
      if (!providerModule) {
        return res.status(400).json({ error: `${provider}는 지원되지 않는 AI 프로바이더입니다.` });
      }

      // 2-1. 실제로 쓸 모델을 서버가 먼저 정한다. 모델을 비운 요청도 아래 검사를 똑같이 거친다.
      const effectiveModel = resolveEffectiveModel(provider, model);
      if (!effectiveModel) {
        return res.status(400).json({ error: '사용할 AI 모델을 정할 수 없습니다.' });
      }

      // 2-2. 모델 허용목록 검증
      const enabledModels = (await getSetting('enabled_models')) || {};
      const allowedModels = enabledModels[provider];
      if (
        Array.isArray(allowedModels) &&
        allowedModels.length > 0 &&
        !allowedModels.includes(effectiveModel)
      ) {
        return res
          .status(400)
          .json({ error: `${effectiveModel}은(는) 현재 허용되지 않은 모델입니다.` });
      }

      // 2-3. 학생 제한 모델 게이트 — 교사·관리자·개별 예외(premium_models) 학생만 통과
      const restrictedModels = (await getSetting('student_restricted_models')) || [];
      const access = checkModelAccess(effectiveModel, req.user, restrictedModels);
      if (!access.allowed) {
        return res.status(403).json({ error: access.error });
      }

      // 3. 일일 사용량 확인 (atomic upsert로 race condition 방지). 날짜는 한국 시간 기준
      const today = kstDate();
      const dailyLimit = req.user.daily_limit || 100000;

      const usage = await queryOne(
        'SELECT SUM(input_tokens + output_tokens) as total_tokens FROM usage_daily WHERE user_id = ? AND date = ?',
        [userId, today],
      );

      const totalUsed = usage?.total_tokens || 0;
      if (totalUsed >= dailyLimit) {
        return res.status(429).json({
          error: '오늘의 사용량 한도에 도달했습니다. 내일 다시 시도해주세요.',
          usage: { used: totalUsed, limit: dailyLimit },
        });
      }

      // 4. 대화 생성 또는 확인
      let convId = conversationId;
      const now = new Date().toISOString();

      if (!convId) {
        convId = crypto.randomUUID();
        const title = (message || '').slice(0, 50) || '새 대화';
        await run(
          'INSERT INTO conversations (id, user_id, title, provider, model, owner_role, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          [convId, userId, title, provider, effectiveModel, req.user.role, now, now],
        );
      } else {
        // 대화 소유권 확인
        const conv = await queryOne('SELECT id FROM conversations WHERE id = ? AND user_id = ?', [
          convId,
          userId,
        ]);
        if (!conv) {
          return res.status(404).json({ error: '대화를 찾을 수 없습니다.' });
        }
        await markStaffConversation(convId, req.user);
      }

      // 5. 교사/관리자: URL 내용 자동 가져오기 (백그라운드, 응답 차단하지 않음)
      let enrichedMessage = message;
      const isTeacherOrAdmin = req.user.role === 'teacher' || req.user.role === 'admin';
      if (isTeacherOrAdmin && message) {
        try {
          const urlContext = await fetchUrlsFromMessage(message);
          if (urlContext) {
            enrichedMessage = message + urlContext;
            console.log(`[chat] URL 내용 가져옴 (${urlContext.length}자 추가)`);
          }
        } catch (err) {
          console.error('[chat] URL 가져오기 실패:', err.message);
        }
      }

      // 6. 사용자 메시지 저장 (enrichedMessage에 URL 내용 포함)
      // 큰 텍스트 파일은 컨텍스트 초과를 막기 위해 미리 샘플링 후 DB에 저장
      const { files: storedFiles, sampledFiles: currentSampledFiles } = sampleLargeTextFiles(
        files || [],
      );
      const userMsgId = crypto.randomUUID();
      const filesJson = JSON.stringify(storedFiles);
      if (process.env.NODE_ENV !== 'production') {
        console.log(
          `[chat] 파일 ${files?.length || 0}개 수신:`,
          files?.map((f) => ({ name: f.name, type: f.type })),
        );
        if (currentSampledFiles.length > 0) {
          console.log(
            `[chat] 큰 텍스트 파일 ${currentSampledFiles.length}개 자동 샘플링:`,
            currentSampledFiles.map((f) => `${f.name} (원본 ${f.originalChars}자)`),
          );
        }
      }
      await run(
        'INSERT INTO messages (id, conversation_id, role, content, files, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        [userMsgId, convId, 'user', enrichedMessage, filesJson, now],
      );

      // 7. 대화 기록 조회 (최근 MAX_HISTORY_MESSAGES개만 — AI 컨텍스트 제한)
      const history = await queryAll(
        `SELECT role, content, files FROM messages WHERE conversation_id = ?
       ORDER BY created_at DESC LIMIT ?`,
        [convId, MAX_HISTORY_MESSAGES],
      );
      // DESC로 가져온 후 시간순으로 다시 정렬
      history.reverse();
      // 최근 N개로 자르면 맨 앞이 답변(assistant)일 수 있다. AI API는 사용자 메시지로 시작해야 하므로
      // 여기서 조용히 뺀다. 토큰 트리밍에 맡기면 50개를 넘는 대화마다 매 턴 요약 호출이 일어난다.
      while (history.length > 1 && history[0].role === 'assistant') {
        history.shift();
      }

      // 첨부 수명 정책 — 원본은 첨부한 턴과 다음 턴까지만, 그 뒤는 요약으로 보낸다(DB 원본은 그대로)
      const attachmentResult = applyAttachmentPolicy(history);
      const policyHistory = attachmentResult.history;

      // 토큰 기반 히스토리 트리밍 — 학생은 고정 상한(기본 60,000), 교사·관리자는 모델 한도
      const selectedModel = effectiveModel;
      const isStudent = req.user.role === 'student';
      const studentBudget = isStudent
        ? Number(await getSetting('student_input_budget')) || 60000
        : undefined;
      const { trimmedHistory, trimmedCount, totalEstimatedTokens, droppedMessages } =
        trimHistoryByTokens(policyHistory, provider, selectedModel, {
          maxInputTokens: studentBudget,
        });

      // 트리밍된 메시지를 AI로 요약 (맥락 유지)
      let conversationSummary = null;
      if (droppedMessages.length > 0) {
        try {
          conversationSummary = await summarizeMessages(droppedMessages, provider);
        } catch (err) {
          console.warn(`[chat] 요약 생성 실패, 기존 방식으로 진행: ${err.message}`);
        }
      }

      if (process.env.NODE_ENV !== 'production') {
        const filesInHistory = trimmedHistory.filter((m) => {
          try {
            const f = JSON.parse(m.files);
            return f.length > 0;
          } catch {
            return false;
          }
        });
        console.log(
          `[chat] 히스토리 ${history.length}개 중 ${trimmedHistory.length}개 사용 (${trimmedCount}개 트리밍), 추정 ${totalEstimatedTokens} 토큰, 파일 포함 ${filesInHistory.length}개${conversationSummary ? ', 요약 생성됨' : ''}`,
        );
      }

      // 8. SSE 헤더 설정
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders();

      // conversationId를 클라이언트에 전달 (새 대화 생성 시 필요)
      res.write(`data: ${JSON.stringify({ type: 'conversationId', conversationId: convId })}\n\n`);

      // 트리밍된 경우 클라이언트에 경고 전송
      if (trimmedCount > 0) {
        res.write(
          `data: ${JSON.stringify({
            type: 'context_trimmed',
            trimmedCount,
            totalMessages: history.length,
            usedMessages: trimmedHistory.length,
            estimatedTokens: totalEstimatedTokens,
            hasSummary: !!conversationSummary,
          })}\n\n`,
        );
      }

      // 9. 프로바이더별 메시지 빌드 및 스트리밍 처리
      // 교사/관리자는 시스템 프롬프트 없이 자유롭게 사용.
      // 학생은 관리자 지시문(프로젝트 모드면 빼고) 뒤에 고정 안전 문단을 늘 붙인다.
      const isStaff = req.user.role === 'teacher' || req.user.role === 'admin';
      const adminPrompt =
        isStaff || req.user.chat_mode === 'project'
          ? ''
          : (await getSetting('system_prompt')) || '';
      let systemPrompt = buildBaseSystemPrompt(req.user, adminPrompt);

      // 대화 요약이 있으면 시스템 프롬프트에 삽입
      if (conversationSummary) {
        const summaryBlock = `[이전 대화 요약]\n${conversationSummary}\n\n위 내용은 이전 대화를 요약한 것입니다. 이 맥락을 참고하여 현재 대화를 이어가세요.`;
        systemPrompt = systemPrompt ? `${systemPrompt}\n\n${summaryBlock}` : summaryBlock;
      }

      // 앞서 올린 첨부를 요약으로 바꿔 보냈음을 알린다
      if (attachmentResult.summarizedCount > 0) {
        res.write(
          `data: ${JSON.stringify({
            type: 'attachments_summarized',
            count: attachmentResult.summarizedCount,
          })}\n\n`,
        );
      }

      // 큰 텍스트 파일이 샘플링된 경우 안내 추가 (코드로만 분석 가능함을 AI에게 알림)
      const samplingNotice = buildSamplingNotice(currentSampledFiles);
      if (samplingNotice) {
        systemPrompt = systemPrompt ? `${systemPrompt}\n\n${samplingNotice}` : samplingNotice;
        res.write(
          `data: ${JSON.stringify({
            type: 'files_sampled',
            files: currentSampledFiles,
          })}\n\n`,
        );
      }

      const providerMessages = providerModule.buildMessages(trimmedHistory);

      // 프로바이더별 기능 플래그 확인
      const providerFeatures = PROVIDERS[provider]?.features || {};
      const options = {};
      if (web_search && providerFeatures.webSearch) {
        options.webSearch = true;
      }

      // 코드 실행 도구 — 3중 게이트(kill switch + DB 토글 + role) 통과 시 자동 활성화
      // 클라이언트 code_execution=false 면 명시적 옵트아웃으로 존중
      if (providerFeatures.codeExecution && code_execution !== false) {
        try {
          const ceEnabled = await isCodeExecutionEnabled(provider, req.user);
          if (ceEnabled) {
            options.codeExecution = true;
            console.log(
              `[chat] 코드 실행 활성화: provider=${provider}, role=${req.user.role}, userId=${userId}`,
            );
            res.write(`data: ${JSON.stringify({ type: 'code_execution_enabled', provider })}\n\n`);
          }
        } catch (gateErr) {
          // 게이트 조회 실패 시 안전 기본값(비활성)으로 폴백
          console.warn('[chat] 코드 실행 게이트 조회 실패, 비활성으로 폴백:', gateErr.message);
        }
      }

      // 스트리밍 idle 타임아웃 — provider가 onDone/onError를 끝내 호출하지 않거나
      // 스트림이 멈춘 경우 무한 대기(freeze)를 방지한다. 코드 실행은 서버사이드
      // 연산으로 텍스트 출력 사이 공백이 길 수 있어 더 넉넉한 한도를 적용한다.
      const streamIdleMs = options.codeExecution
        ? parseInt(process.env.STREAM_IDLE_TIMEOUT_CODE_MS, 10) || 300000
        : parseInt(process.env.STREAM_IDLE_TIMEOUT_MS, 10) || 120000;

      // 학생이 탭을 닫거나 응답이 멈추면 AI 호출을 끊는다. 끊지 않으면 생성이 끝까지 이어져 비용만 나간다.
      const abortController = new AbortController();
      let partialContent = '';
      let clientGone = false;
      res.on('close', () => {
        if (!res.writableEnded) {
          clientGone = true;
          abortController.abort();
        }
      });

      let result;
      try {
        result = await new Promise((resolve, reject) => {
          // settle-once 가드: onDone/onError/타임아웃 중 정확히 한 번만 종료되도록 보장
          let settled = false;
          let idleTimer;
          const clearIdle = () => {
            if (idleTimer) clearTimeout(idleTimer);
          };
          const resetIdle = () => {
            clearIdle();
            idleTimer = setTimeout(() => {
              if (settled) return;
              settled = true;
              abortController.abort();
              reject(new Error('AI 응답이 지연되어 시간 초과되었습니다. 다시 시도해주세요.'));
            }, streamIdleMs);
          };
          resetIdle();

          providerModule.streamChat({
            messages: providerMessages,
            systemPrompt,
            model: effectiveModel,
            options,
            signal: abortController.signal,
            onText: (text) => {
              resetIdle();
              partialContent += text;
              if (!clientGone) {
                res.write(`data: ${JSON.stringify({ type: 'text', content: text })}\n\n`);
              }
            },
            onDone: (doneResult) => {
              if (settled) return;
              settled = true;
              clearIdle();
              res.write(
                `data: ${JSON.stringify({
                  type: 'done',
                  usage: { input: doneResult.inputTokens, output: doneResult.outputTokens },
                })}\n\n`,
              );
              res.end();
              resolve(doneResult);
            },
            onError: (error) => {
              if (settled) return;
              settled = true;
              clearIdle();
              reject(error);
            },
          });
        });
      } catch (streamError) {
        // 중간에 끊긴 답변도 저장한다. 저장하지 않으면 다음 요청에서 사용자 메시지가 연달아 쌓이고,
        // 이미 생성된 출력 토큰이 사용량에서 빠진다. 입력 토큰은 알 수 없어 추정한 출력만 집계한다.
        if (partialContent.trim()) {
          const outputEstimate = estimateTokens(partialContent);
          await run(
            'INSERT INTO messages (id, conversation_id, role, content, input_tokens, output_tokens, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
            [
              crypto.randomUUID(),
              convId,
              'assistant',
              partialContent,
              0,
              outputEstimate,
              new Date().toISOString(),
            ],
          ).catch((e) => console.error('[chat] 중단된 답변 저장 실패:', e.message));
          await recordUsage(userId, today, provider, 0, outputEstimate).catch((e) =>
            console.error('[chat] 중단된 답변 사용량 기록 실패:', e.message),
          );
        }
        if (clientGone) {
          console.log(`[chat] 클라이언트 연결 종료로 AI 호출 중단: userId=${userId}`);
          return;
        }
        throw streamError;
      }

      // 10. 어시스턴트 메시지 저장
      const assistantMsgId = crypto.randomUUID();
      const doneAt = new Date().toISOString();
      await run(
        'INSERT INTO messages (id, conversation_id, role, content, input_tokens, output_tokens, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [
          assistantMsgId,
          convId,
          'assistant',
          result.fullContent,
          result.inputTokens,
          result.outputTokens,
          doneAt,
        ],
      );

      // 11. 일일 사용량 업데이트 (atomic upsert — race condition 방지)
      await recordUsage(userId, today, provider, result.inputTokens, result.outputTokens);

      // 12. 첫 번째 메시지인 경우 대화 제목 업데이트
      const messageCount = await queryOne(
        "SELECT COUNT(*) as cnt FROM messages WHERE conversation_id = ? AND role = 'user'",
        [convId],
      );
      if (messageCount?.cnt === 1) {
        const title = (message || '').slice(0, 50) || '새 대화';
        await run('UPDATE conversations SET title = ? WHERE id = ?', [title, convId]);
      }

      // 13. 대화 updated_at 업데이트
      await run('UPDATE conversations SET updated_at = ? WHERE id = ?', [doneAt, convId]);
    } catch (error) {
      console.error('채팅 오류:', error);

      // 프로덕션에서는 내부 에러 메시지 노출 방지
      const safeMessage =
        process.env.NODE_ENV === 'production'
          ? 'AI 응답 중 오류가 발생했습니다.'
          : error.message || 'AI 응답 중 오류가 발생했습니다.';

      // SSE 헤더가 이미 전송된 경우 에러 이벤트 전송 (이미 끝난 응답에는 쓰지 않는다)
      if (res.writableEnded || res.destroyed) {
        return;
      }
      if (res.headersSent) {
        res.write(`data: ${JSON.stringify({ type: 'error', message: safeMessage })}\n\n`);
        res.end();
      } else {
        res.status(500).json({ error: safeMessage });
      }
    }
  },
);

export default router;
