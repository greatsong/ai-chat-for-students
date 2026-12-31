import { useState } from 'react';
import { Link } from 'react-router-dom';
import articles from '../data/privacyPolicy.json';
import { previousSections } from '../data/privacyPolicy20260318';

// 글은 client/src/data/privacyPolicy.json에 있다. 정보를 다루는 방식을 바꾸면 그 글도 함께 고친다.
const sections = articles.map(({ title, items }, i) => ({
  id: `article-${i + 1}`,
  title: `제${i + 1}조 (${title})`,
  content: items.map((item) =>
    typeof item === 'string'
      ? { type: 'text', value: item }
      : { type: 'table', headers: item.heads, rows: item.rows },
  ),
}));

// 콘텐츠 블록 렌더러
function ContentRenderer({ blocks }) {
  return (
    <div className="space-y-3">
      {blocks.map((block, i) => {
        switch (block.type) {
          case 'text':
            return (
              <p
                key={i}
                className="text-sm leading-relaxed text-gray-600 whitespace-pre-line break-keep"
              >
                {block.value}
              </p>
            );
          case 'subtitle':
            return (
              <h3 key={i} className="text-sm font-semibold text-gray-800 mt-2">
                {block.value}
              </h3>
            );
          case 'list':
            return (
              <ul key={i} className="space-y-1.5 ml-1">
                {block.items.map((item, j) => (
                  <li key={j} className="flex items-start gap-2 text-sm text-gray-600">
                    <span className="text-indigo-400 mt-1.5 flex-shrink-0">
                      <svg className="w-1.5 h-1.5" fill="currentColor" viewBox="0 0 8 8">
                        <circle cx="4" cy="4" r="4" />
                      </svg>
                    </span>
                    <span className="leading-relaxed">{item}</span>
                  </li>
                ))}
              </ul>
            );
          case 'table':
            return (
              <div key={i} className="overflow-x-auto rounded-lg border border-gray-200">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-gray-50">
                      {block.headers.map((h, j) => (
                        <th
                          key={j}
                          className="px-4 py-2.5 text-left font-semibold text-gray-700 border-b border-gray-200"
                        >
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {block.rows.map((row, j) => (
                      <tr key={j} className={j % 2 === 1 ? 'bg-gray-50/50' : ''}>
                        {row.map((cell, k) => (
                          <td
                            key={k}
                            className="px-4 py-2.5 text-gray-600 border-b border-gray-100 break-keep"
                          >
                            {cell}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          default:
            return null;
        }
      })}
    </div>
  );
}

export default function PrivacyPage() {
  const [openSections, setOpenSections] = useState(new Set(['article-1']));

  const toggleSection = (id) => {
    const next = new Set(openSections);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setOpenSections(next);
  };

  const expandAll = () => setOpenSections(new Set(sections.map((s) => s.id)));
  const collapseAll = () => setOpenSections(new Set());

  return (
    <div className="min-h-screen py-8 px-4 bg-gradient-to-br from-blue-50 to-indigo-100">
      <div className="max-w-3xl mx-auto">
        {/* Header */}
        <div className="rounded-2xl shadow-lg border border-gray-200 p-8 mb-6 bg-white">
          <div className="flex items-center justify-between mb-4">
            <Link
              to="/login"
              className="flex items-center text-sm text-gray-400 hover:text-gray-600 transition-colors"
            >
              <svg
                className="w-4 h-4 mr-1"
                fill="none"
                viewBox="0 0 24 24"
                strokeWidth={2}
                stroke="currentColor"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M10.5 19.5 3 12m0 0 7.5-7.5M3 12h18"
                />
              </svg>
              돌아가기
            </Link>
            <div className="flex gap-2 text-xs">
              <button onClick={expandAll} className="text-indigo-600 hover:underline">
                모두 펼치기
              </button>
              <span className="text-gray-300">|</span>
              <button onClick={collapseAll} className="text-indigo-600 hover:underline">
                모두 접기
              </button>
            </div>
          </div>

          <div className="flex items-center mb-4">
            <div className="p-3 bg-indigo-100 rounded-xl mr-4">
              <svg
                className="w-7 h-7 text-indigo-600"
                fill="none"
                viewBox="0 0 24 24"
                strokeWidth={1.5}
                stroke="currentColor"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M9 12.75 11.25 15 15 9.75m-3-7.036A11.959 11.959 0 0 1 3.598 6 11.99 11.99 0 0 0 3 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285Z"
                />
              </svg>
            </div>
            <div>
              <h1 className="text-2xl font-bold text-gray-900">개인정보 처리방침</h1>
              <p className="text-sm mt-1 text-gray-400">
                당곡고 학생을 위한 AI 채팅(당곡 AI) | 2026년 12월 31일 고침
              </p>
            </div>
          </div>

          <p className="text-sm leading-relaxed text-gray-500">
            당곡고등학교(이하 &lsquo;학교&rsquo;)는 당곡 AI에서 학생과 교사의 개인정보를 다음과 같이
            처리합니다. 받는 정보, 보관 기간, 맡기는 업체와 안전조치는 지금도 아래와 같습니다.
            온라인 동의는 2027학년도에 쓰기 전에 새로 받습니다.
          </p>
        </div>

        {/* Accordion Sections */}
        <div className="space-y-3">
          {sections.map((section) => {
            const isOpen = openSections.has(section.id);
            return (
              <div
                key={section.id}
                className="rounded-xl shadow-sm border border-gray-200 overflow-hidden bg-white"
              >
                <button
                  onClick={() => toggleSection(section.id)}
                  className="w-full flex items-center justify-between p-5 text-left hover:bg-gray-50 transition-colors"
                >
                  <h2 className="font-semibold text-sm md:text-base text-gray-900">
                    {section.title}
                  </h2>
                  <svg
                    className={`w-5 h-5 text-gray-400 flex-shrink-0 ml-2 transition-transform ${
                      isOpen ? 'rotate-180' : ''
                    }`}
                    fill="none"
                    viewBox="0 0 24 24"
                    strokeWidth={2}
                    stroke="currentColor"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="m19.5 8.25-7.5 7.5-7.5-7.5"
                    />
                  </svg>
                </button>
                {isOpen && (
                  <div className="px-5 pb-5 border-t border-gray-100">
                    <div className="pt-4">
                      <ContentRenderer blocks={section.content} />
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* 이전 처리방침 */}
        <details className="mt-6 rounded-xl shadow-sm border border-gray-200 bg-white p-5">
          <summary className="cursor-pointer text-sm font-semibold text-gray-600">
            이전 처리방침 보기 (2026년 3월 18일)
          </summary>
          <div className="mt-4 space-y-5">
            {previousSections.map((section) => (
              <section key={section.id}>
                <h2 className="font-semibold text-sm text-gray-700 mb-2">{section.title}</h2>
                <ContentRenderer blocks={section.content} />
              </section>
            ))}
          </div>
        </details>

        {/* Footer */}
        <div className="mt-8 text-center text-xs pb-8 text-gray-400">
          <p>&copy; 2026 당곡고 학생을 위한 AI 채팅. All rights reserved.</p>
        </div>
      </div>
    </div>
  );
}
