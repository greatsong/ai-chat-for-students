import { GoogleGenerativeAI } from '@google/generative-ai';
import { getApiKey } from '../utils/apiKeys.js';
import { withRetry } from '../utils/retry.js';

let cachedKey = null;
let genAI = null;

// Gemini 4 세대는 생각 단계 기본값이 high(Carbon은 medium)라 첫 글자가 늦다. 채팅용으로 낮춘다.
// 실측(2026-12-22, Vertex AI, 삼차방정식 풀이, 2회씩) 첫 글자까지:
//   Helium  기본 5.5·8.5초, medium 5.8·5.2초, low 4.2·3.7초 (3.8 Flash 기본 medium은 9.2·8.4초)
//   Carbon  기본 11.5·14.6초, low 2.2·2.3초
//   Neon    기본 15.4·13.6초, low 10.3·16.8초 — 속도 차이는 없으나 어려운 질문에서 길어지지 않게 low
// Helium은 3.8 Flash와 같은 단계(medium)를 유지해도 더 빠르다. 목록에 없는 모델은 기본값을 쓴다.
const GEMINI_THINKING_LEVEL = {
  'gemini-helium': 'medium',
  'gemini-4-carbon': 'low',
  'gemini-4-neon': 'low',
};

async function getClient() {
  const key = await getApiKey('google');
  if (!genAI || key !== cachedKey) {
    cachedKey = key;
    genAI = new GoogleGenerativeAI(key);
  }
  return genAI;
}

/**
 * 대화 기록에서 Gemini 메시지 배열 생성
 * @param {Array} history - DB에서 조회한 메시지 배열
 * @returns {Array} Gemini contents format
 */
export function buildMessages(history) {
  return history.map((msg) => {
    const parts = [];

    if (msg.role === 'user' && msg.files) {
      let files = [];
      try {
        files = JSON.parse(msg.files);
      } catch {
        // 파싱 실패 시 빈 배열
      }

      for (const f of files) {
        if (f.type === 'image') {
          parts.push({
            inlineData: {
              mimeType: f.mimeType,
              data: f.data,
            },
          });
        } else if (f.type === 'pdf') {
          parts.push({
            inlineData: {
              mimeType: 'application/pdf',
              data: f.data,
            },
          });
        } else if (f.type === 'text') {
          parts.push({ text: `[파일: ${f.name}]\n${f.data}` });
        }
      }
    }

    // 빈 text 파트는 Gemini가 거부할 수 있으므로 내용이 있을 때만 넣는다
    if (msg.content && msg.content.trim()) {
      parts.push({ text: msg.content });
    } else if (parts.length === 0) {
      parts.push({ text: ' ' });
    }

    return {
      role: msg.role === 'assistant' ? 'model' : 'user',
      parts,
    };
  });
}

/**
 * Gemini 스트리밍 채팅
 * @param {Object} params
 * @param {Array} params.messages - Gemini 포맷 메시지 배열
 * @param {string} params.systemPrompt - 시스템 프롬프트
 * @param {string} params.model - 모델 ID
 * @param {Function} params.onText - 텍스트 청크 콜백
 * @param {Function} params.onDone - 완료 콜백
 * @param {Function} params.onError - 에러 콜백
 * @param {Object} params.options - { webSearch, codeExecution }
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
    const client = await getClient();

    // 도구 설정
    const tools = [];
    if (options.webSearch) {
      tools.push({ googleSearch: {} });
    }
    if (options.codeExecution) {
      tools.push({ codeExecution: {} });
    }

    const modelConfig = {
      model: model || 'gemini-helium',
    };

    const thinkingLevel = GEMINI_THINKING_LEVEL[modelConfig.model];
    if (thinkingLevel) {
      modelConfig.generationConfig = { thinkingConfig: { thinkingLevel } };
    }

    if (systemPrompt) {
      modelConfig.systemInstruction = systemPrompt;
    }

    if (tools.length > 0) {
      modelConfig.tools = tools;
    }

    const generativeModel = client.getGenerativeModel(modelConfig);

    // 마지막 메시지를 분리 (sendMessageStream 용)
    const lastMessage = messages[messages.length - 1];
    const chatHistory = messages.slice(0, -1);

    const chat = generativeModel.startChat({
      history: chatHistory,
    });

    const result = await chat.sendMessageStream(lastMessage.parts, { signal });

    let fullContent = '';

    for await (const chunk of result.stream) {
      const text = chunk.text();
      if (text) {
        fullContent += text;
        onText(text);
      }
    }

    // 최종 응답에서 사용량 메타데이터 추출
    const response = await result.response;
    const usageMetadata = response.usageMetadata || {};
    const inputTokens = usageMetadata.promptTokenCount || 0;
    // 생각(thinking) 토큰은 candidatesTokenCount에 들어가지 않지만 출력 토큰으로 과금된다
    const outputTokens =
      (usageMetadata.candidatesTokenCount || 0) + (usageMetadata.thoughtsTokenCount || 0);

    // 검색 결과 및 코드 실행 결과 확인
    let searchResults = null;
    let codeResult = null;

    const candidate = response.candidates?.[0];
    if (candidate?.groundingMetadata) {
      searchResults = candidate.groundingMetadata;
    }

    // 코드 실행 결과가 있으면 텍스트에 추가
    if (candidate?.content?.parts) {
      for (const part of candidate.content.parts) {
        if (part.executableCode) {
          const codeBlock = `\n\`\`\`${part.executableCode.language || 'python'}\n${part.executableCode.code}\n\`\`\`\n`;
          if (!fullContent.includes(part.executableCode.code)) {
            fullContent += codeBlock;
            onText(codeBlock);
          }
        }
        if (part.codeExecutionResult) {
          codeResult = part.codeExecutionResult;
          const resultBlock = `\n**실행 결과:**\n\`\`\`\n${part.codeExecutionResult.output}\n\`\`\`\n`;
          if (!fullContent.includes(part.codeExecutionResult.output)) {
            fullContent += resultBlock;
            onText(resultBlock);
          }
        }
      }
    }

    onDone({
      fullContent,
      inputTokens,
      outputTokens,
      searchResults,
      codeResult,
    });
  } catch (error) {
    onError(error);
  }
}

/**
 * Gemini 이미지 생성
 * @param {Object} params
 * @param {string} params.prompt - 이미지 생성 프롬프트
 * @param {string} params.model - 모델 ID (기본: gemini-nano-banana-2.1)
 * @returns {{ imageData: string, mimeType: string }}
 */
export async function generateImage({ prompt, model }) {
  const client = await getClient();
  const imageModel = client.getGenerativeModel({
    model: model || 'gemini-nano-banana-2.1',
  });

  const result = await withRetry(() =>
    imageModel.generateContent({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        responseModalities: ['image', 'text'],
      },
    }),
  );

  const response = result.response;
  const candidate = response.candidates?.[0];

  if (candidate?.content?.parts) {
    for (const part of candidate.content.parts) {
      if (part.inlineData) {
        return {
          imageData: part.inlineData.data,
          mimeType: part.inlineData.mimeType || 'image/png',
        };
      }
    }
  }

  throw new Error('이미지 생성에 실패했습니다. 응답에 이미지가 포함되지 않았습니다.');
}
