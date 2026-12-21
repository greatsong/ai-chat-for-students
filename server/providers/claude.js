import Anthropic from '@anthropic-ai/sdk';
import { getApiKey } from '../utils/apiKeys.js';

let cachedKey = null;
let anthropic = null;

// thinking을 끌 수 없는 모델 — effort 'low'로 생각을 짧게 제한한다 (streamChat 참고)
const LOW_EFFORT_MODELS = new Set([
  'claude-sonnet-5-6',
  'claude-opus-5-6',
  'claude-sonnet-5-5',
  'claude-opus-5-5',
]);

// 안전 분류기(cyber·bio 등)가 요청을 거절하면 응답이 비거나 중간에 끊기는 모델.
// 서버측 폴백(beta, fallbacks: 'default')을 켜면 Anthropic이 거절 유형별 권장 모델로
// 같은 요청을 다시 실행한다. Sonnet 5.6은 bio·cryptanalysis 거절을 Sonnet 5.5로 재시도하고,
// general_harms·reasoning_extraction 거절은 재시도하지 않는다.
const REFUSAL_FALLBACK_MODELS = new Set([
  'claude-sonnet-5-6',
  'claude-opus-5-6',
  'claude-sonnet-5-5',
  'claude-opus-5-5',
]);

// 위기 상황에서 거절된 학생에게도 맞도록 사람에게 잇는 안내를 먼저 둔다.
export const REFUSAL_NOTICE =
  '이 질문에는 안전 정책에 따라 답변할 수 없습니다. 힘든 일이 있거나 도움이 필요하면 담임 선생님이나 학교 상담실(Wee 클래스)에 꼭 이야기해 주세요. 공부와 관련된 질문이라면 표현을 바꿔 다시 물어봐도 됩니다.';

async function getClient() {
  const key = await getApiKey('anthropic');
  if (!anthropic || key !== cachedKey) {
    cachedKey = key;
    anthropic = new Anthropic({ apiKey: key });
  }
  return anthropic;
}

/**
 * 파일을 Anthropic 콘텐츠 블록으로 변환
 * @param {Array} files - [{type, data, mimeType, name}]
 * @returns {Array} Anthropic content blocks
 */
function filesToContentBlocks(files) {
  if (!files || files.length === 0) return [];

  const blocks = [];

  for (const f of files) {
    if (f.type === 'image') {
      blocks.push({
        type: 'image',
        source: {
          type: 'base64',
          media_type: f.mimeType,
          data: f.data,
        },
      });
    } else if (f.type === 'pdf') {
      blocks.push({
        type: 'document',
        source: {
          type: 'base64',
          media_type: 'application/pdf',
          data: f.data,
        },
      });
    } else if (f.type === 'text') {
      blocks.push({
        type: 'text',
        text: `[파일: ${f.name}]\n${f.data}`,
      });
    }
  }

  return blocks;
}

/**
 * 대화 기록에서 Anthropic 메시지 배열 생성
 * @param {Array} history - DB에서 조회한 메시지 배열
 * @returns {Array} Anthropic messages format
 */
export function buildMessages(history) {
  return history.map((msg) => {
    if (msg.role === 'user' && msg.files) {
      let files = [];
      try {
        files = typeof msg.files === 'string' ? JSON.parse(msg.files) : msg.files;
      } catch {
        // 파싱 실패 시 빈 배열
      }

      if (files.length > 0) {
        console.log(
          `[claude.buildMessages] 파일 ${files.length}개:`,
          files.map((f) => ({
            type: f.type,
            mimeType: f.mimeType,
            dataLen: f.data?.length || 0,
          })),
        );
        const contentBlocks = filesToContentBlocks(files);
        console.log(`[claude.buildMessages] 콘텐츠 블록 ${contentBlocks.length}개 생성`);
        // 빈 텍스트 블록은 Claude API가 거부하므로, 내용이 있을 때만 추가
        if (msg.content && msg.content.trim()) {
          contentBlocks.push({ type: 'text', text: msg.content });
        }
        return { role: 'user', content: contentBlocks };
      }
    }

    // 빈 content는 Claude API가 거부하므로 기본값 제공
    return { role: msg.role, content: msg.content || ' ' };
  });
}

/**
 * 프롬프트 캐싱 지점을 마지막 메시지의 마지막 블록에 둔다. 설계: docs/DESIGN-attachment-tokens.md 3-5
 * 이번 요청의 시스템 프롬프트·히스토리 전체가 캐시에 쓰이고, 5분 안에 이어지는 다음 질문은 같은 앞부분을
 * 캐시 읽기 단가(기본 입력의 10%)로 처리한다. 원본 배열은 바꾸지 않는다.
 * @param {Array} messages - Anthropic 포맷 메시지
 * @returns {Array}
 */
export function withCacheBreakpoint(messages) {
  if (!Array.isArray(messages) || messages.length === 0) return messages;
  const lastIndex = messages.length - 1;
  const last = messages[lastIndex];
  const blocks =
    typeof last.content === 'string'
      ? [{ type: 'text', text: last.content || ' ' }]
      : Array.isArray(last.content)
        ? [...last.content]
        : [];
  if (blocks.length === 0) return messages;
  blocks[blocks.length - 1] = {
    ...blocks[blocks.length - 1],
    cache_control: { type: 'ephemeral' },
  };
  const next = [...messages];
  next[lastIndex] = { ...last, content: blocks };
  return next;
}

/**
 * 사용량을 기본 입력 단가 기준 토큰으로 환산한다. 캐시 쓰기는 1.25배, 캐시 읽기는 0.1배로 과금된다.
 * 일일 한도와 사용량 화면이 실제 비용과 맞도록 이 값을 입력 토큰으로 기록한다.
 * @param {{ input_tokens?: number, cache_creation_input_tokens?: number, cache_read_input_tokens?: number }} usage
 * @returns {number}
 */
export function billableInputTokens(usage = {}) {
  return Math.round(
    (usage.input_tokens || 0) +
      (usage.cache_creation_input_tokens || 0) * 1.25 +
      (usage.cache_read_input_tokens || 0) * 0.1,
  );
}

// 코드 실행 server_tool_use 블록 이름 (버전별)
//   - 현재(_20250825+): bash_code_execution, text_editor_code_execution
//   - 레거시(_20250522): code_execution
const CODE_TOOL_NAMES = ['code_execution', 'bash_code_execution', 'text_editor_code_execution'];

/**
 * 최종 메시지 content 블록에서 코드 실행 도구 사용/결과를 사람이 읽을 텍스트로 변환
 *
 * 도구 버전별로 결과 블록 타입이 다르므로 둘 다 처리한다:
 *   - 현재(_20250825 이상, _20260120/_20260521 포함):
 *       bash_code_execution_tool_result / text_editor_code_execution_tool_result
 *       (content.type: bash_code_execution_result 등, stdout/stderr/return_code)
 *   - 레거시(_20250522, Python 전용):
 *       code_execution_tool_result (content.type: code_execution_result)
 *
 * @param {Array} contentBlocks - finalMessage.content
 * @returns {string} 마크다운 형식 텍스트 (실행 코드 + 결과)
 */
export function extractCodeExecutionOutput(contentBlocks) {
  const parts = [];

  for (const block of contentBlocks) {
    const type = block?.type;

    // 1) 실행한 코드/명령
    if (type === 'server_tool_use' && CODE_TOOL_NAMES.includes(block.name)) {
      const code = block.input?.code ?? block.input?.command ?? '';
      if (code) {
        parts.push(`\n\n**실행한 코드:**\n\`\`\`\n${code}\n\`\`\``);
      }
      continue;
    }

    // 2) 실행 결과 — bash(현재) + 레거시 둘 다
    if (type === 'bash_code_execution_tool_result' || type === 'code_execution_tool_result') {
      const content = block.content;
      // 에러 형태 (content.type이 *_error 이거나 error_code 보유)
      if (content?.type?.endsWith('_error') || content?.error_code) {
        parts.push(`\n\n**실행 오류:** ${content.error_code || content.type || 'unknown'}`);
        continue;
      }
      const stdout = content?.stdout || '';
      const stderr = content?.stderr || '';
      const rc = content?.return_code;
      let body = stdout;
      if (stderr) body += (body ? '\n' : '') + `[stderr] ${stderr}`;
      if (!body) body = '(출력 없음)';
      const rcText = rc !== undefined && rc !== null ? ` (return code: ${rc})` : '';
      parts.push(`\n\n**실행 결과**${rcText}:\n\`\`\`\n${body}\n\`\`\``);
      continue;
    }

    // 3) 파일 작업 결과 (현재 버전 text_editor)
    if (type === 'text_editor_code_execution_tool_result') {
      const content = block.content;
      if (content?.type?.endsWith('_error') || content?.error_code) {
        parts.push(`\n\n**파일 작업 오류:** ${content.error_code || 'unknown'}`);
        continue;
      }
      const fileContent = content?.content;
      if (typeof fileContent === 'string' && fileContent) {
        parts.push(`\n\n**파일 내용:**\n\`\`\`\n${fileContent}\n\`\`\``);
      }
      continue;
    }
  }

  return parts.join('');
}

/**
 * Claude 스트리밍 채팅
 * @param {Object} params
 * @param {Array} params.messages - Anthropic 포맷 메시지 배열
 * @param {string} params.systemPrompt - 시스템 프롬프트
 * @param {string} params.model - 모델 ID
 * @param {Function} params.onText - 텍스트 청크 콜백
 * @param {Function} params.onDone - 완료 콜백 ({ fullContent, inputTokens, outputTokens })
 * @param {Function} params.onError - 에러 콜백
 * @param {Object} [params.options] - { codeExecution: boolean }
 */
export async function streamChat({
  messages,
  systemPrompt,
  model,
  onText,
  onDone,
  onError,
  options = {},
  signal,
}) {
  try {
    // 디버그: 메시지 구조 확인 (base64 데이터는 길이만 표시)
    const debugMessages = messages.map((m) => {
      if (Array.isArray(m.content)) {
        return {
          role: m.role,
          content: m.content.map((block) => {
            if (block.type === 'image') {
              return {
                type: 'image',
                media_type: block.source?.media_type,
                dataLen: block.source?.data?.length || 0,
              };
            }
            if (block.type === 'document') {
              return {
                type: 'document',
                media_type: block.source?.media_type,
                dataLen: block.source?.data?.length || 0,
              };
            }
            return { type: block.type, textLen: block.text?.length || 0 };
          }),
        };
      }
      return { role: m.role, contentLen: (m.content || '').length };
    });
    console.log('[claude.streamChat] 메시지 구조:', JSON.stringify(debugMessages));

    const streamParams = {
      model: model || 'claude-sonnet-5-6',
      max_tokens: 16384,
      messages: withCacheBreakpoint(messages),
    };

    // Sonnet 5·Opus 5는 thinking 파라미터를 생략하면 adaptive thinking이 켜져
    // 첫 토큰까지 지연이 커진다 → Vercel 120초 프록시에서 SSE 502 위험
    // (gpt-5.5-pro 추론 모델과 동일한 실패 패턴). 빠른 스트리밍 응답을
    // 보장하기 위해 thinking을 명시적으로 끈다.
    // 주의: Opus 5는 disabled + effort xhigh/max 조합이 400 에러 —
    // effort를 별도 지정하지 않으므로(기본 high) 현재 조합은 유효하다.
    // Sonnet 5.5·Opus 5.5와 후속 5.6은 disabled를 보내면 400이다. effort 'low'로 생각을 짧게 제한한다.
    //   (Sonnet 5.6은 between_tools도 400이라 effort가 유일한 조절 수단이다)
    //   Opus 5.5 실측(2026-09-23): 첫 토큰 2~3초, 전체 응답은 Opus 5 disabled보다 짧았다.
    //   Sonnet 5.5 실측(2026-09-30, 3차 방정식 풀이): low 첫 토큰 0.7초·전체 9.1초,
    //   생각을 끄는 between_tools는 0.9초·11.1초, 기본 high는 5.5초·14.4초.
    // 'claude-opus-5-5'·'claude-sonnet-5-5'도 구형 ID로 시작하므로 startsWith 대신 정확히 비교한다.
    const modelId = streamParams.model;
    if (LOW_EFFORT_MODELS.has(modelId)) {
      streamParams.output_config = { effort: 'low' };
    } else if (modelId === 'claude-sonnet-5' || modelId === 'claude-opus-5') {
      streamParams.thinking = { type: 'disabled' };
    }

    if (systemPrompt) {
      streamParams.system = systemPrompt;
    }

    // 코드 실행 도구 (선택) — Claude가 샌드박스에서 코드를 실행해 데이터 분석.
    // _20260521: 최신 버전(_20260120과 동일 런타임 + 셀당 90초 제한을 모델에 노출).
    // 결과는 bash_code_execution_tool_result 블록으로 옴 → extractCodeExecutionOutput 참고.
    if (options.codeExecution) {
      streamParams.tools = [{ type: 'code_execution_20260521', name: 'code_execution' }];
      console.log('[claude.streamChat] 코드 실행 도구 활성화');
    }

    const client = await getClient();
    // 거절 폴백은 beta 엔드포인트로만 보낼 수 있다. 같은 스트림 안에서 폴백 모델이
    // 이어서 답하므로 text 이벤트 처리는 그대로 둔다.
    // signal: 학생이 연결을 끊으면 chat 라우트가 abort해 생성을 멈춘다(비용 절감)
    const stream = REFUSAL_FALLBACK_MODELS.has(modelId)
      ? client.beta.messages.stream(
          {
            ...streamParams,
            betas: ['server-side-fallback-2026-07-01'],
            fallbacks: 'default',
          },
          { signal },
        )
      : client.messages.stream(streamParams, { signal });

    let fullContent = '';

    stream.on('text', (text) => {
      fullContent += text;
      onText(text);
    });

    stream.on('finalMessage', (message) => {
      // 코드 실행 결과 블록은 text 이벤트로 안 옴 — 최종 메시지에서 직접 추출해 추가
      if (options.codeExecution) {
        const toolOutput = extractCodeExecutionOutput(message.content || []);
        if (toolOutput) {
          fullContent += toolOutput;
          onText(toolOutput);
        }
      }
      if (message.usage?.iterations?.some((it) => it.type === 'fallback_message')) {
        console.log(`[claude.streamChat] 거절 폴백: ${modelId} → ${message.model}`);
      }
      // 폴백까지 모두 거절하면 응답이 비거나 중간에 끊긴다 → 학생에게 이유를 알린다
      if (message.stop_reason === 'refusal') {
        console.warn(
          `[claude.streamChat] 안전 정책 거절 (${message.model}, ${message.stop_details?.category ?? 'unknown'})`,
        );
        const notice = `${fullContent ? '\n\n' : ''}${REFUSAL_NOTICE}`;
        fullContent += notice;
        onText(notice);
      }
      const inputTokens = billableInputTokens(message.usage);
      const outputTokens = message.usage?.output_tokens || 0;
      if (message.usage?.cache_read_input_tokens) {
        console.log(
          `[claude.streamChat] 캐시 읽기 ${message.usage.cache_read_input_tokens} 토큰 (환산 입력 ${inputTokens})`,
        );
      }
      onDone({ fullContent, inputTokens, outputTokens });
    });

    stream.on('error', (error) => {
      stream.abort();
      onError(error);
    });

    // 스트림 완료 대기
    await stream.finalMessage();
  } catch (error) {
    onError(error);
  }
}
