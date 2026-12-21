// 2026-12-17 윤리 점검 반영: 학생 안내 문구와 '평가받기' 확인 창
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('../lib/api', () => ({
  apiPost: vi.fn(async () => ({ token: 'fake-token' })),
}));

import { apiPost } from '../lib/api';
import SendToEvaluatorButton, {
  EVALUATOR_CONFIRM_MESSAGE,
} from '../components/chat/SendToEvaluatorButton';
import WelcomeScreen from '../components/chat/WelcomeScreen';
import { PRIVACY_NOTICE_LINES, INPUT_HINT, FIRST_VISIT_KEY } from '../lib/privacyNotice';

const messages = [
  { role: 'user', content: '가상 질문' },
  { role: 'assistant', content: '가상 답변' },
];

describe('평가받기 확인 창', () => {
  beforeEach(() => {
    apiPost.mockClear();
    vi.spyOn(window, 'open').mockReturnValue({
      opener: {},
      location: { replace: vi.fn() },
      close: vi.fn(),
    });
  });

  it('문구가 정해진 그대로다', () => {
    expect(EVALUATOR_CONFIRM_MESSAGE).toBe(
      '이름(학번)과 이 대화 전체가 평가 앱으로 넘어가 평가 AI로 전송됩니다. 평가 앱은 연습 피드백용이며 성적에는 쓰지 않습니다.',
    );
  });

  it('단추를 누르면 확인 창만 뜨고 아무것도 보내지 않는다', () => {
    render(<SendToEvaluatorButton conversationId="c1" messages={messages} />);
    fireEvent.click(screen.getByText('평가받기'));
    expect(screen.getByRole('dialog')).toHaveTextContent(EVALUATOR_CONFIRM_MESSAGE);
    expect(apiPost).not.toHaveBeenCalled();
    expect(window.open).not.toHaveBeenCalled();
  });

  it('취소하면 창이 닫히고 아무것도 보내지 않는다', () => {
    render(<SendToEvaluatorButton conversationId="c1" messages={messages} />);
    fireEvent.click(screen.getByText('평가받기'));
    fireEvent.click(screen.getByText('취소'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(apiPost).not.toHaveBeenCalled();
    expect(window.open).not.toHaveBeenCalled();
  });

  it('보내기를 누르면 그때 토큰을 받고 평가 앱을 연다', async () => {
    render(<SendToEvaluatorButton conversationId="c1" messages={messages} />);
    fireEvent.click(screen.getByText('평가받기'));
    fireEvent.click(screen.getByText('보내기'));
    expect(window.open).toHaveBeenCalledTimes(1);
    await vi.waitFor(() =>
      expect(apiPost).toHaveBeenCalledWith('/share', { conversationId: 'c1' }),
    );
  });
});

describe('학생 안내 문구', () => {
  it('세 줄이 열람, 전송, 보관을 사실대로 말하고 가운데점을 쓰지 않는다', () => {
    const all = [...PRIVACY_NOTICE_LINES, INPUT_HINT].join(' ');
    expect(all).toContain('담당 관리자 선생님 한 분');
    expect(all).toContain('열어 본 기록이 남습니다');
    expect(all).toContain('Anthropic, OpenAI, Upstage');
    expect(all).toContain('학년이 끝나면');
    expect(all).not.toContain('·');
  });

  it('환영 화면에 새 안내가 나오고 옛 문구는 없다', () => {
    localStorage.setItem(FIRST_VISIT_KEY, 'true');
    render(<WelcomeScreen userRole="student" />);
    for (const line of PRIVACY_NOTICE_LINES) {
      expect(screen.getAllByText(line).length).toBeGreaterThan(0);
    }
    expect(document.body.textContent).not.toContain('교사가 수업 지도 목적으로 열람');
  });

  it('안내가 바뀌어 예전에 닫은 학생도 첫 방문 안내를 한 번 더 본다', () => {
    localStorage.clear();
    localStorage.setItem('first_visit_seen', 'true');
    render(<WelcomeScreen userRole="student" />);
    expect(screen.getByText('확인했습니다')).toBeInTheDocument();
  });
});
