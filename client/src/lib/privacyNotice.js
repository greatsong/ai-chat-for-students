// 학생에게 보이는 대화 기록 안내. 첫 화면, 가입 동의, 입력창 아래가 같은 사실을 말하도록 한곳에 둔다.
// 사실 근거: 학생 대화 열람은 관리자 전용 API(requireAdmin)이고 열람마다 감사 기록이 남는다.
// 질문과 첨부는 학생이 고른 AI 회사로 간다. 처리방침의 보관 기간은 '학년도 종료 후 파기'.

export const NOTICE_VIEW =
  '대화 기록은 학교 서버에 저장됩니다. 담당 관리자 선생님 한 분만 필요할 때 열어 볼 수 있고, 열어 본 기록이 남습니다.';

export const NOTICE_SEND =
  '질문과 첨부 파일은 답을 만들기 위해 내가 고른 AI 회사(Anthropic, OpenAI, Upstage 등)로 보내집니다.';

export const NOTICE_KEEP = '대화 기록은 학년이 끝나면 지웁니다.';

export const PRIVACY_NOTICE_LINES = [NOTICE_VIEW, NOTICE_SEND, NOTICE_KEEP];

// 입력창 아래에 늘 보이는 짧은 한 줄
export const INPUT_HINT =
  '대화는 저장되고 담당 관리자 선생님이 필요할 때 볼 수 있어요. 질문은 내가 고른 AI 회사로 보내지고, 기록은 학년이 끝나면 지워요.';

// 안내 문구가 바뀌면 이 값을 올려 첫 방문 안내를 한 번 더 보여 준다.
export const FIRST_VISIT_KEY = 'first_visit_seen_v2';
