/**
 * 학생 제한 모델 게이트
 *
 * enabled_models(전역 허용목록)를 통과한 모델이라도, student_restricted_models에 든 모델은
 * 학생에게 차단한다. 교사·관리자는 항상 사용 가능하고, 학생은 users.premium_models = 1로
 * 개별 예외를 받은 경우에만 사용 가능하다.
 *
 * 상황에 따라 전체 학생에게 열어야 할 때는 설정 페이지에서 해당 모델의 잠금을 해제하면 된다.
 */

/**
 * 교체된 모델 → 후속 모델.
 * 배포 전에 열어 둔 화면이나 아직 갱신되지 않은 화면은 옛 이름을 보낸다. 허용목록·학생 잠금 검사 전에
 * 후속 모델로 바꿔, 채팅이 거부되지 않으면서 후속 모델의 잠금이 그대로 적용되게 한다.
 */
export const RETIRED_MODEL_SUCCESSORS = {
  'claude-sonnet-5-5': 'claude-sonnet-5-6',
  'claude-opus-5-5': 'claude-opus-5-6',
  'gpt-6.1-sol': 'gpt-6.2-sol',
  'gemini-3.8-flash': 'gemini-helium',
  'gemini-4-argon': 'gemini-4-carbon',
  'gemini-3.1-pro-preview': 'gemini-4-neon',
};

export function resolveRetiredModel(model) {
  return Object.hasOwn(RETIRED_MODEL_SUCCESSORS, model ?? '')
    ? RETIRED_MODEL_SUCCESSORS[model]
    : model;
}

export const DEFAULT_STUDENT_RESTRICTED_MODELS = ['claude-opus-5-6'];

/**
 * 요청에 모델이 없을 때 쓰는 프로바이더별 기본 모델.
 * 각 프로바이더 모듈의 `model || '...'` 기본값과 같아야 한다(테스트로 확인).
 * 서버가 먼저 실제 모델을 정해야 허용목록과 학생 제한 검사를 건너뛰는 길이 없다.
 */
export const DEFAULT_MODEL_BY_PROVIDER = {
  claude: 'claude-sonnet-5-6',
  gemini: 'gemini-helium',
  openai: 'gpt-6.2-sol',
  solar: 'solar-pro4',
};

/**
 * 실제로 호출할 모델. 요청 모델이 비었으면(undefined, null, 빈 문자열) 프로바이더 기본 모델,
 * 교체된 옛 모델이면 후속 모델.
 * @param {string} provider
 * @param {string|null|undefined} model
 * @returns {string|undefined}
 */
export function resolveEffectiveModel(provider, model) {
  return resolveRetiredModel(model) || DEFAULT_MODEL_BY_PROVIDER[provider];
}

/**
 * 이 사용자가 제한 모델을 사용할 수 있는가 (역할 또는 개별 예외)
 * @param {{ role?: string, premium_models?: number|boolean }} user
 */
export function canUsePremiumModels(user) {
  const role = user?.role || 'student';
  if (role === 'teacher' || role === 'admin') return true;
  return user?.premium_models === 1 || user?.premium_models === true;
}

/**
 * 이 사용자에게 실제로 차단되는 모델 ID 목록
 * @param {object} user
 * @param {string[]|null|undefined} restrictedModels - student_restricted_models 설정값
 * @returns {string[]}
 */
export function getRestrictedModelsForUser(user, restrictedModels) {
  if (!Array.isArray(restrictedModels) || restrictedModels.length === 0) return [];
  if (canUsePremiumModels(user)) return [];
  return restrictedModels;
}

/**
 * 모델 사용 가능 여부 판정 (chat.js 라우트에서 사용)
 * @returns {{ allowed: boolean, error?: string }}
 */
export function checkModelAccess(model, user, restrictedModels) {
  // 빈 모델은 호출 쪽에서 resolveEffectiveModel로 먼저 채운다. 여기까지 비어 오면 막는다.
  if (!model) return { allowed: false, error: '사용할 AI 모델을 정할 수 없습니다.' };
  const blocked = getRestrictedModelsForUser(user, restrictedModels);
  if (blocked.includes(model)) {
    return {
      allowed: false,
      error: `${model}은(는) 교사 승인이 필요한 모델입니다. 다른 모델을 선택해주세요.`,
    };
  }
  return { allowed: true };
}
