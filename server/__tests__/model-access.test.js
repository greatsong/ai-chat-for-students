/**
 * 학생 제한 모델 게이트 테스트 (server/utils/modelAccess.js)
 *
 * - 교사·관리자는 제한 모델도 사용 가능
 * - 학생은 제한 모델 차단, premium_models = 1이면 허용
 * - 제한 목록이 비어 있으면 전원 허용
 */
import { describe, it, expect } from 'vitest';
import {
  canUsePremiumModels,
  getRestrictedModelsForUser,
  checkModelAccess,
  resolveEffectiveModel,
  DEFAULT_MODEL_BY_PROVIDER,
  resolveRetiredModel,
  RETIRED_MODEL_SUCCESSORS,
  DEFAULT_STUDENT_RESTRICTED_MODELS,
} from '../utils/modelAccess.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { PROVIDERS } from '../utils/shared.js';

const restricted = ['claude-opus-5-6'];
const student = { role: 'student', premium_models: 0 };
const premiumStudent = { role: 'student', premium_models: 1 };
const teacher = { role: 'teacher' };
const admin = { role: 'admin' };

describe('canUsePremiumModels', () => {
  it('교사·관리자는 항상 허용', () => {
    expect(canUsePremiumModels(teacher)).toBe(true);
    expect(canUsePremiumModels(admin)).toBe(true);
  });
  it('일반 학생은 불허, 개별 예외 학생은 허용', () => {
    expect(canUsePremiumModels(student)).toBe(false);
    expect(canUsePremiumModels(premiumStudent)).toBe(true);
    expect(canUsePremiumModels({ role: 'student', premium_models: true })).toBe(true);
  });
  it('role 누락 시 학생으로 간주', () => {
    expect(canUsePremiumModels({})).toBe(false);
    expect(canUsePremiumModels(null)).toBe(false);
  });
});

describe('getRestrictedModelsForUser', () => {
  it('학생에게는 제한 목록 그대로', () => {
    expect(getRestrictedModelsForUser(student, restricted)).toEqual(['claude-opus-5-6']);
  });
  it('교사·예외 학생에게는 빈 목록', () => {
    expect(getRestrictedModelsForUser(teacher, restricted)).toEqual([]);
    expect(getRestrictedModelsForUser(premiumStudent, restricted)).toEqual([]);
  });
  it('설정이 비어 있거나 잘못된 형식이면 빈 목록', () => {
    expect(getRestrictedModelsForUser(student, [])).toEqual([]);
    expect(getRestrictedModelsForUser(student, null)).toEqual([]);
    expect(getRestrictedModelsForUser(student, undefined)).toEqual([]);
    expect(getRestrictedModelsForUser(student, 'claude-opus-5-6')).toEqual([]);
  });
});

describe('checkModelAccess', () => {
  it('학생이 Opus 요청 → 차단 + 안내 메시지', () => {
    const r = checkModelAccess('claude-opus-5-6', student, restricted);
    expect(r.allowed).toBe(false);
    expect(r.error).toContain('교사 승인');
  });
  it('학생이 Sonnet 요청 → 통과', () => {
    expect(checkModelAccess('claude-sonnet-5-6', student, restricted).allowed).toBe(true);
  });
  it('교사가 Opus 요청 → 통과', () => {
    expect(checkModelAccess('claude-opus-5-6', teacher, restricted).allowed).toBe(true);
  });
  it('예외 학생이 Opus 요청 → 통과', () => {
    expect(checkModelAccess('claude-opus-5-6', premiumStudent, restricted).allowed).toBe(true);
  });
  it('제한 목록이 비어 있으면 학생도 Opus 통과 (전체 오픈 상황)', () => {
    expect(checkModelAccess('claude-opus-5-6', student, []).allowed).toBe(true);
  });
  it('model 미지정이 그대로 들어오면 막는다(호출 쪽에서 기본 모델로 먼저 채워야 함)', () => {
    expect(checkModelAccess(undefined, student, restricted).allowed).toBe(false);
    expect(checkModelAccess('', teacher, restricted).allowed).toBe(false);
  });
  it('기본 제한 목록에 Opus 5가 포함된다', () => {
    expect(DEFAULT_STUDENT_RESTRICTED_MODELS).toContain('claude-opus-5-6');
  });
});

describe('resolveRetiredModel', () => {
  it('옛 화면이 보낸 모델 이름을 후속 모델로 바꾼다', () => {
    expect(resolveRetiredModel('claude-sonnet-5-5')).toBe('claude-sonnet-5-6');
    expect(resolveRetiredModel('gemini-3.8-flash')).toBe('gemini-helium');
  });
  it('현재 모델과 빈 값은 그대로 둔다', () => {
    for (const id of ['claude-sonnet-5-6', 'gpt-6.1-terra', 'constructor', null, undefined]) {
      expect(resolveRetiredModel(id)).toBe(id);
    }
  });
  it('후속 모델이 다시 교체 대상이 되지 않는다', () => {
    for (const to of Object.values(RETIRED_MODEL_SUCCESSORS)) {
      expect(resolveRetiredModel(to)).toBe(to);
    }
  });
  it('옛 이름으로 보내도 후속 모델의 학생 잠금이 적용된다', () => {
    const model = resolveRetiredModel('claude-opus-5-5');
    expect(checkModelAccess(model, student, restricted).allowed).toBe(false);
    expect(checkModelAccess(model, teacher, restricted).allowed).toBe(true);
  });
});

describe('resolveEffectiveModel: 빈 모델을 서버가 먼저 기본 모델로 정함', () => {
  it('모델이 비면 프로바이더 기본 모델', () => {
    expect(resolveEffectiveModel('gemini', undefined)).toBe('gemini-helium');
    expect(resolveEffectiveModel('gemini', null)).toBe('gemini-helium');
    expect(resolveEffectiveModel('gemini', '')).toBe('gemini-helium');
    expect(resolveEffectiveModel('claude', undefined)).toBe('claude-sonnet-5-6');
  });
  it('모델이 있으면 그대로', () => {
    expect(resolveEffectiveModel('openai', 'gpt-6-luna')).toBe('gpt-6-luna');
  });
  it('옛 모델 이름이면 후속 모델', () => {
    for (const [from, to] of Object.entries(RETIRED_MODEL_SUCCESSORS)) {
      expect(resolveEffectiveModel('claude', from)).toBe(to);
    }
  });
  it('모르는 프로바이더는 undefined', () => {
    expect(resolveEffectiveModel('unknown', undefined)).toBeUndefined();
  });
  it('기본 모델로 채운 뒤 검사하면 제한 모델을 비운 학생 요청이 막힌다', () => {
    const geminiLocked = ['gemini-helium', 'gemini-4-carbon', 'gemini-4-neon'];
    const m = resolveEffectiveModel('gemini', undefined);
    expect(checkModelAccess(m, student, geminiLocked).allowed).toBe(false);
    expect(checkModelAccess(m, teacher, geminiLocked).allowed).toBe(true);
  });
  it('기본 모델표가 카탈로그 첫 모델과 같다', () => {
    for (const [provider, def] of Object.entries(PROVIDERS)) {
      expect(DEFAULT_MODEL_BY_PROVIDER[provider]).toBe(def.models[0].id);
    }
  });
  it('기본 모델표가 각 프로바이더 모듈의 기본값과 같다(빈 모델 동작이 바뀌지 않음)', () => {
    const dir = path.dirname(fileURLToPath(import.meta.url));
    for (const [provider, expected] of Object.entries(DEFAULT_MODEL_BY_PROVIDER)) {
      const src = fs.readFileSync(path.join(dir, '..', 'providers', `${provider}.js`), 'utf8');
      const m = src.match(/model:\s*model\s*\|\|\s*'([^']+)'/);
      expect(m?.[1]).toBe(expected);
    }
  });
});
