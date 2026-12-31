// 처리방침 화면: 새 글 열두 조와 이전 처리방침이 모두 보이는지 확인한다
import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import PrivacyPage from '../pages/PrivacyPage';
import articles from '../data/privacyPolicy.json';

const open = () => {
  render(
    <MemoryRouter>
      <PrivacyPage />
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByText('모두 펼치기'));
};

describe('개인정보 처리방침 화면', () => {
  it('열두 조의 글과 표를 모두 보여 준다', () => {
    open();
    expect(articles).toHaveLength(12);
    articles.forEach(({ title, items }, i) => {
      expect(screen.getByText(`제${i + 1}조 (${title})`)).toBeInTheDocument();
      items.forEach((item) => {
        if (typeof item === 'string') expect(screen.getByText(item)).toBeInTheDocument();
        else
          item.rows.forEach((row) => expect(screen.getAllByText(row[0]).length).toBeGreaterThan(0));
      });
    });
  });

  it('빈칸이 남아 있지 않다', () => {
    expect(JSON.stringify(articles)).not.toMatch(/\[[가-힣]/);
    expect(JSON.stringify(articles)).not.toMatch(/2027\.\s{2,}/);
  });

  it('이전 처리방침도 볼 수 있다', () => {
    open();
    expect(screen.getByText('이전 처리방침 보기 (2026년 3월 18일)')).toBeInTheDocument();
    expect(screen.getByText('제10조 (개인정보 처리방침의 변경)')).toBeInTheDocument();
  });
});
