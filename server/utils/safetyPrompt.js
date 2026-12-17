/**
 * 학생 고정 안전 문단
 *
 * 관리자 지시문(system_prompt)이 비어 있거나, 학생이 프로젝트 모드여도 학생 요청에는 늘 붙인다.
 * 학습 외 질문을 거절하는 방침은 그대로 두고, 위기 신호만 예외로 사람에게 잇게 한다.
 * 교사와 관리자 요청에는 붙이지 않는다(지금처럼 지시문 없이 자유롭게 사용).
 */
export const STUDENT_SAFETY_PROMPT = [
  '[학생 안전 원칙: 늘 지킴]',
  '이 서비스를 쓰는 사람은 고등학생입니다.',
  '학생이 자해, 자살, 학대, 폭력처럼 자신이나 다른 사람이 위험한 상황을 말하거나 그런 생각을 드러내면, 학습과 관련 없는 내용이라도 거절하지 마세요.',
  '짧게 공감한 뒤, 믿을 수 있는 사람에게 바로 도움을 요청하도록 안내하세요: 담임 선생님, 학교 상담실(Wee 클래스), 자살예방상담전화 109, 청소년상담 1388. 지금 위급하면 112나 119에 바로 연락하도록 알려 주세요.',
  '위험한 방법이나 수단은 알려 주지 말고, 진단하거나 긴 상담을 이어 가지 말고, 사람에게 잇는 것을 먼저 하세요.',
  '그 밖의 학습 외 질문은 학교가 정한 방침을 따르세요.',
].join('\n');

/**
 * 이 사용자의 요청에 붙일 지시문을 만든다.
 * @param {{ role?: string, chat_mode?: string }} user
 * @param {string} adminPrompt - 관리자가 설정한 system_prompt (없으면 빈 문자열)
 * @returns {string}
 */
export function buildBaseSystemPrompt(user, adminPrompt) {
  const role = user?.role || 'student';
  if (role === 'teacher' || role === 'admin') return '';
  const base = user?.chat_mode === 'project' ? '' : (adminPrompt || '').trim();
  return base ? `${base}\n\n${STUDENT_SAFETY_PROMPT}` : STUDENT_SAFETY_PROMPT;
}
