import { useState } from 'react';
import { apiPost } from '../../lib/api';

// 평가 앱 주소 (proof-of-process). 배포 시 VITE_EVALUATOR_URL 로 주입.
const EVALUATOR_URL = import.meta.env.VITE_EVALUATOR_URL || 'https://pro-of-ai.vercel.app';

// 보내기 전에 꼭 보여 주는 확인 문구. 취소하면 아무것도 보내지 않는다.
export const EVALUATOR_CONFIRM_MESSAGE =
  '이름(학번)과 이 대화 전체가 평가 앱으로 넘어가 평가 AI로 전송됩니다. 평가 앱은 연습 피드백용이며 성적에는 쓰지 않습니다.';

/**
 * 현재 대화를 외부 평가 앱으로 넘기는 "평가받기" 버튼.
 * 서버에서 일회용 공유 토큰을 발급받아 평가 앱을 #import=<토큰> 프래그먼트로 연다.
 * (토큰은 쿼리스트링이 아닌 프래그먼트로 전달 — 서버 로그/Referer 에 남지 않음)
 */
export default function SendToEvaluatorButton({ conversationId, messages = [], disabled }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [confirming, setConfirming] = useState(false);

  const exportable = messages.filter((m) => m.role === 'user' || m.role === 'assistant');
  // 서버에 저장된 대화 id 가 있어야 공유 가능 (스트리밍 중/새 대화는 id 없음)
  const isDisabled = disabled || loading || !conversationId || exportable.length === 0;

  // 1단계: 단추를 누르면 확인 창만 연다(아무것도 보내지 않음)
  const handleClick = () => {
    if (isDisabled) return;
    setError('');
    setConfirming(true);
  };

  // 2단계: 확인 창의 '보내기'를 눌렀을 때만 토큰을 받고 평가 앱을 연다.
  // 이 클릭이 새 사용자 동작이라 아래 window.open이 팝업 차단에 걸리지 않는다.
  const handleConfirm = async () => {
    setConfirming(false);
    if (isDisabled) return;

    // 팝업 차단 회피: 사용자 클릭 제스처 안에서 먼저 빈 탭을 연다.
    const win = window.open('about:blank', '_blank');
    // 역탭내빙 방지: 새 탭이 이 페이지(window.opener)에 접근하지 못하게 차단
    if (win) win.opener = null;

    setLoading(true);
    try {
      const { token } = await apiPost('/share', { conversationId });
      const target = `${EVALUATOR_URL}/#import=${token}`;
      if (win) {
        win.location.replace(target);
      } else {
        // 팝업이 막힌 경우: 현재 탭에서 이동
        window.location.href = target;
      }
    } catch (err) {
      if (win) win.close();
      setError(err.message || '평가 앱으로 보내지 못했습니다.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative">
      <button
        onClick={handleClick}
        disabled={isDisabled}
        title={
          !conversationId
            ? '대화를 시작한 뒤에 평가받을 수 있어요'
            : '이 대화를 평가 앱으로 보내 연습 피드백 받기(보내기 전에 확인 창이 떠요)'
        }
        className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-gray-600 rounded-lg border border-gray-200 bg-white hover:bg-gray-50 hover:text-blue-600 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
      >
        {loading ? (
          <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
            <circle
              className="opacity-25"
              cx="12"
              cy="12"
              r="10"
              stroke="currentColor"
              strokeWidth="4"
            />
            <path
              className="opacity-75"
              fill="currentColor"
              d="M4 12a8 8 0 018-8V0C5.4 0 0 5.4 0 12h4z"
            />
          </svg>
        ) : (
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"
            />
          </svg>
        )}
        평가받기
      </button>

      {confirming && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40"
          role="dialog"
          aria-modal="true"
          aria-labelledby="evaluator-confirm-title"
        >
          <div className="w-full max-w-sm mx-4 bg-white rounded-2xl shadow-2xl p-6">
            <h2 id="evaluator-confirm-title" className="text-base font-bold text-gray-900 mb-3">
              평가 앱으로 보낼까요?
            </h2>
            <p className="text-sm text-gray-700 leading-relaxed mb-5">
              {EVALUATOR_CONFIRM_MESSAGE}
            </p>
            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => setConfirming(false)}
                className="flex-1 px-4 py-2.5 text-sm text-gray-600 bg-gray-100 rounded-xl hover:bg-gray-200 transition-colors"
              >
                취소
              </button>
              <button
                type="button"
                onClick={handleConfirm}
                className="flex-1 px-4 py-2.5 text-sm font-medium text-white bg-blue-600 rounded-xl hover:bg-blue-700 transition-colors"
              >
                보내기
              </button>
            </div>
          </div>
        </div>
      )}

      {error && (
        <div className="absolute right-0 mt-1 w-56 px-3 py-2 text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg shadow-sm z-20">
          {error}
        </div>
      )}
    </div>
  );
}
