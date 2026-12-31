// 2026. 3. 18.부터 쓰던 처리방침. 제12조에 따라 지금 화면 아래에서 볼 수 있게 남겨 둔다. 고치지 않는다.
export const previousSections = [
  {
    id: 'purpose',
    title: '제1조 (개인정보의 수집 및 이용 목적)',
    content: [
      {
        type: 'text',
        value: `당곡고 학생을 위한 AI 채팅(이하 '서비스')은 다음의 목적을 위해 개인정보를 수집·이용합니다.`,
      },
      {
        type: 'list',
        items: [
          '회원 관리: Google OAuth 로그인, 본인 확인, 서비스 이용 자격 관리',
          'AI 채팅 서비스 제공: 4종 AI(Claude, Gemini, ChatGPT, Solar)를 활용한 수업용 채팅',
          '교사 관리 기능: 학생 승인, 사용량 모니터링, 대화 내역 관리',
          '서비스 개선: 이용 통계 분석 및 서비스 품질 향상',
        ],
      },
      {
        type: 'text',
        value:
          '수집된 개인정보는 위 목적 이외의 용도로 사용되지 않으며, 목적이 변경될 경우 별도의 동의를 받겠습니다.',
      },
    ],
  },
  {
    id: 'items',
    title: '제2조 (수집하는 개인정보 항목)',
    content: [
      { type: 'subtitle', value: 'Google OAuth 로그인 시 자동 수집' },
      {
        type: 'list',
        items: [
          '이메일 주소 (@danggok.hs.kr)',
          '이름 (Google 계정 표시 이름)',
          '프로필 사진 (Google 계정 프로필 이미지 URL)',
        ],
      },
      { type: 'subtitle', value: '서비스 이용 중 자동 생성' },
      {
        type: 'list',
        items: ['AI 채팅 대화 기록 (질문·답변 내용)', '일일 토큰 사용량', '로그인 기록'],
      },
      { type: 'text', value: '위 항목 외의 개인정보는 수집하지 않습니다.' },
    ],
  },
  {
    id: 'retention',
    title: '제3조 (개인정보의 보유 및 이용 기간)',
    content: [
      { type: 'text', value: '개인정보는 수집 목적이 달성된 후 지체 없이 파기합니다.' },
      {
        type: 'list',
        items: [
          '회원 정보 및 대화 기록: 해당 학년도 종료 후 파기',
          '서비스 이용 기록: 해당 학년도 종료 후 파기',
        ],
      },
      {
        type: 'text',
        value:
          '단, 관계 법령에 의해 보존이 필요한 경우 해당 기간 동안 보관합니다.\n• 통신비밀보호법: 로그인 기록 3개월',
      },
    ],
  },
  {
    id: 'destruction',
    title: '제4조 (개인정보의 파기 절차 및 방법)',
    content: [
      { type: 'subtitle', value: '파기 절차' },
      {
        type: 'text',
        value:
          '이용 목적이 달성된 개인정보는 내부 방침 및 관련 법령에 따라 일정 기간 저장된 후 파기됩니다.',
      },
      { type: 'subtitle', value: '파기 방법' },
      {
        type: 'list',
        items: [
          '전자적 파일: 복구 불가능한 방법으로 영구 삭제',
          '데이터베이스 기록: Turso(libSQL Cloud)에서 완전 삭제',
        ],
      },
    ],
  },
  {
    id: 'security',
    title: '제5조 (개인정보의 안전성 확보 조치)',
    content: [
      {
        type: 'text',
        value: '서비스는 개인정보의 안전성 확보를 위해 다음과 같은 조치를 취하고 있습니다.',
      },
      {
        type: 'list',
        items: [
          'HTTPS 암호화 통신: 모든 데이터 전송 구간에 TLS 암호화 적용',
          'Google OAuth 2.0 인증: 안전한 제3자 인증 방식 사용',
          'JWT 토큰 기반 세션 관리: 서버 측 토큰 검증으로 인증 보안 확보',
          '학교 이메일 도메인 제한: @danggok.hs.kr 도메인만 로그인 허용',
          '교사 승인제: 학생 계정은 교사 승인 후에만 서비스 이용 가능',
          '일일 토큰 사용량 제한: AI API 과도한 사용 방지',
        ],
      },
    ],
  },
  {
    id: 'delegation',
    title: '제6조 (개인정보 처리 위탁)',
    content: [
      {
        type: 'text',
        value: '서비스는 서비스 제공을 위해 다음과 같이 개인정보 처리를 위탁하고 있습니다.',
      },
      {
        type: 'table',
        headers: ['수탁자', '위탁 업무', '보유 기간'],
        rows: [
          ['Turso (libSQL Cloud)', '데이터베이스 호스팅', '위탁 계약 종료 시'],
          ['Google LLC', 'OAuth 인증 제공', '위탁 계약 종료 시'],
        ],
      },
      {
        type: 'text',
        value:
          '수탁자는 위탁받은 업무 범위를 초과하여 개인정보를 이용하거나 제3자에게 제공하지 않습니다.',
      },
    ],
  },
  {
    id: 'thirdparty',
    title: '제7조 (개인정보의 제3자 제공 및 AI API 이용)',
    content: [
      {
        type: 'text',
        value:
          '서비스는 원칙적으로 정보주체의 개인정보를 제3자에게 제공하지 않습니다.\n\n다만, AI 채팅 기능 이용 시 다음과 같이 대화 내용이 AI 서비스 제공자에게 기술적으로 전송됩니다.',
      },
      {
        type: 'table',
        headers: ['AI 서비스', '제공자', '전송 데이터', '식별정보 전송'],
        rows: [
          ['Claude', 'Anthropic', '채팅 텍스트, 파일', '미전송'],
          ['Gemini', 'Google', '채팅 텍스트, 파일', '미전송'],
          ['ChatGPT', 'OpenAI', '채팅 텍스트', '미전송'],
          ['Solar', 'Upstage', '채팅 텍스트', '미전송'],
        ],
      },
      {
        type: 'text',
        value:
          '전송되는 데이터에는 개인 식별 정보(이름, 이메일 등)가 포함되지 않으며, 채팅 내용만 AI 응답 생성 목적으로 전달됩니다.',
      },
      { type: 'subtitle', value: '예외적 제3자 제공' },
      {
        type: 'list',
        items: [
          '정보주체가 사전에 동의한 경우',
          '법률에 특별한 규정이 있거나 법령상 의무를 준수하기 위해 불가피한 경우',
        ],
      },
    ],
  },
  {
    id: 'rights',
    title: '제8조 (정보주체의 권리·의무)',
    content: [
      {
        type: 'text',
        value: '사용자(정보주체)는 다음과 같은 권리를 행사할 수 있습니다.',
      },
      {
        type: 'list',
        items: [
          '개인정보 열람 요구',
          '오류 등이 있을 경우 정정 요구',
          '삭제 요구',
          '처리 정지 요구',
        ],
      },
      { type: 'subtitle', value: '권리 행사 방법' },
      {
        type: 'text',
        value:
          '위 권리는 개인정보 보호책임자에게 이메일(greatsong21@gmail.com)로 요청하실 수 있습니다. 요청 접수 후 10일 이내에 처리 결과를 안내드립니다.',
      },
      { type: 'subtitle', value: '학생 및 법정대리인의 권리' },
      {
        type: 'list',
        items: [
          '학생의 데이터는 교사가 교육 목적으로 관리하며, 학생 또는 법정대리인은 해당 교사 또는 개인정보 보호책임자에게 열람·정정·삭제를 요구할 수 있습니다.',
          '14세 미만 아동의 개인정보 수집 시 개인정보보호법 제22조의2에 따릅니다.',
        ],
      },
    ],
  },
  {
    id: 'officer',
    title: '제9조 (개인정보 보호책임자)',
    content: [
      {
        type: 'text',
        value: '서비스의 개인정보 보호책임자는 다음과 같습니다.',
      },
      {
        type: 'list',
        items: [
          '성명: 석리송',
          '직위: 정보과 교사 (당곡고등학교)',
          '이메일: greatsong21@gmail.com',
        ],
      },
      {
        type: 'text',
        value:
          '개인정보 관련 문의, 불만 처리, 피해 구제 등에 관한 사항은 위 담당자에게 문의하실 수 있습니다.',
      },
    ],
  },
  {
    id: 'changes',
    title: '제10조 (개인정보 처리방침의 변경)',
    content: [
      {
        type: 'text',
        value:
          '이 개인정보 처리방침은 2026년 3월 18일부터 적용됩니다.\n\n개인정보 처리방침이 변경되는 경우, 변경 사항을 서비스 내 공지사항을 통해 고지하겠습니다.',
      },
      {
        type: 'list',
        items: ['공고일자: 2026년 3월 18일', '시행일자: 2026년 3월 18일'],
      },
    ],
  },
];
