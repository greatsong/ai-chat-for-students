/**
 * 보안 테스트: 모델 허용목록 검증 로직
 *
 * chat.js의 모델 검증 알고리즘을 순수 함수로 추출하여 단위 테스트합니다.
 * - 허용목록에 있는 모델만 통과
 * - 허용목록이 비어있거나 미설정이면 모든 모델 통과
 * - model이 null/undefined/빈 문자열이면 서버가 먼저 프로바이더 기본 모델로 정한 뒤 검사
 *   (2026-12-17 윤리 점검: 빈 모델로 허용목록과 학생 제한을 건너뛰던 빈틈을 막음)
 */
import { describe, it, expect } from 'vitest';
import { resolveEffectiveModel } from '../utils/modelAccess.js';

/**
 * chat.js POST /api/chat 핸들러의 모델 검증 로직을 추출한 순수 함수
 * @param {string|null} model - 요청된 모델
 * @param {string} provider - AI 프로바이더 (claude, gemini 등)
 * @param {Object} enabledModels - 설정된 허용 모델 목록 { claude: ['model-a'], ... }
 * @returns {{ allowed: boolean, error?: string }}
 */
function validateModel(model, provider, enabledModels) {
  const effectiveModel = resolveEffectiveModel(provider, model);
  if (!effectiveModel) return { allowed: false, error: '사용할 AI 모델을 정할 수 없습니다.' };

  const allowedModels = enabledModels?.[provider];
  if (
    Array.isArray(allowedModels) &&
    allowedModels.length > 0 &&
    !allowedModels.includes(effectiveModel)
  ) {
    return { allowed: false, error: `${effectiveModel}은(는) 현재 허용되지 않은 모델입니다.` };
  }
  return { allowed: true };
}

describe('모델 허용목록 검증', () => {
  const enabledModels = {
    claude: ['claude-sonnet-4-6'],
    gemini: ['gemini-3.5-flash'],
    openai: ['gpt-5.5'],
    solar: ['solar-pro'],
  };

  describe('허용된 모델 → 통과', () => {
    it('claude: claude-sonnet-4-6', () => {
      const result = validateModel('claude-sonnet-4-6', 'claude', enabledModels);
      expect(result.allowed).toBe(true);
    });

    it('gemini: gemini-3.5-flash', () => {
      const result = validateModel('gemini-3.5-flash', 'gemini', enabledModels);
      expect(result.allowed).toBe(true);
    });
  });

  describe('허용되지 않은 모델 → 차단', () => {
    it('claude에서 고비용 모델 시도', () => {
      const result = validateModel('claude-opus-4', 'claude', enabledModels);
      expect(result.allowed).toBe(false);
      expect(result.error).toContain('허용되지 않은');
    });

    it('gemini에서 미승인 모델 시도', () => {
      const result = validateModel('gemini-2.5-pro', 'gemini', enabledModels);
      expect(result.allowed).toBe(false);
    });

    it('openai에서 비활성 모델 시도', () => {
      const result = validateModel('gpt-4o', 'openai', enabledModels);
      expect(result.allowed).toBe(false);
    });
  });

  describe('model이 비면 → 프로바이더 기본 모델로 같은 검사', () => {
    const current = {
      claude: ['claude-sonnet-5-5'],
      gemini: ['gemini-4-argon'],
    };

    it('기본 모델이 허용목록에 있으면 통과', () => {
      expect(validateModel(null, 'claude', current).allowed).toBe(true);
      expect(validateModel(undefined, 'claude', current).allowed).toBe(true);
      expect(validateModel('', 'claude', current).allowed).toBe(true);
    });

    it('기본 모델이 허용목록에 없으면 빈 모델도 차단', () => {
      const result = validateModel(undefined, 'gemini', current);
      expect(result.allowed).toBe(false);
      expect(result.error).toContain('gemini-3.8-flash');
    });

    it('모르는 프로바이더에 빈 모델이면 차단', () => {
      expect(validateModel('', 'unknown', current).allowed).toBe(false);
    });
  });

  describe('enabledModels 설정이 없거나 비어있으면 → 모든 모델 통과', () => {
    it('enabledModels가 null', () => {
      const result = validateModel('claude-opus-4', 'claude', null);
      expect(result.allowed).toBe(true);
    });

    it('enabledModels가 빈 객체', () => {
      const result = validateModel('claude-opus-4', 'claude', {});
      expect(result.allowed).toBe(true);
    });

    it('provider에 해당하는 모델 목록이 없으면 통과', () => {
      const result = validateModel('some-model', 'solar', { claude: ['claude-sonnet-4-6'] });
      expect(result.allowed).toBe(true);
    });

    it('provider 모델 목록이 빈 배열이면 통과', () => {
      const result = validateModel('any-model', 'claude', { claude: [] });
      expect(result.allowed).toBe(true);
    });
  });
});
