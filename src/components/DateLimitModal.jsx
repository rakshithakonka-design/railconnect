import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { CalendarX2, X } from 'lucide-react';

export default function DateLimitModal({ alertInfo, onClose, onUseValidDate }) {
  useEffect(() => {
    if (!alertInfo) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    const timer = window.setTimeout(onClose, 8000);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [alertInfo, onClose]);

  if (!alertInfo || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed top-20 right-4 sm:right-6 z-[90] w-[calc(100vw-2rem)] max-w-xs pointer-events-auto animate-toast-in"
      role="alert"
      aria-live="assertive"
      aria-labelledby="date-limit-title"
      aria-describedby="date-limit-message"
    >
      <div className="bg-white border border-slate-200 rounded-2xl shadow-[0_18px_40px_-16px_rgba(20,43,74,0.28)] overflow-hidden">
        <div className="h-1 w-full bg-[#F28C38]" />
        <div className="p-4">
          <div className="flex items-start justify-between gap-2.5">
            <div className="flex items-start gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-[#FEF1E4] text-[#C2410C] flex items-center justify-center shrink-0 mt-0.5">
                <CalendarX2 className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h2 id="date-limit-title" className="font-display text-sm font-bold text-[#142B4A] leading-tight">
                  {alertInfo.title}
                </h2>
                <p id="date-limit-message" className="text-xs text-[#5B6B7F] mt-1 leading-snug tabular-nums">
                  Choose a date between <span className="font-semibold text-[#1A2433]">{alertInfo.minDate}</span> and{' '}
                  <span className="font-semibold text-[#1A2433]">{alertInfo.maxDate}</span>.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close popup"
              className="p-1 rounded-lg text-[#5B6B7F] hover:text-[#142B4A] hover:bg-[#F4F6F9] shrink-0 transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex items-center justify-end gap-2 mt-3">
            {onUseValidDate && (
              <button
                type="button"
                onClick={onUseValidDate}
                className="px-3 py-1.5 text-xs font-semibold text-white bg-[#142B4A] hover:bg-[#0F223B] rounded-lg transition-colors"
              >
                Use Tomorrow
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-2.5 py-1.5 text-xs font-semibold text-[#5B6B7F] hover:text-[#142B4A] hover:bg-[#F4F6F9] rounded-lg transition-colors"
            >
              Dismiss
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
