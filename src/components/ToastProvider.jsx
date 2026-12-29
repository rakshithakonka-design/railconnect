import { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';

const ToastContext = createContext(null);

const TONE_STYLES = {
  success: {
    container: 'bg-[#FFFFFF] border-emerald-200 text-[#1A2433]',
    iconWrap: 'bg-emerald-50 text-emerald-700',
    Icon: CheckCircle2,
  },
  error: {
    container: 'bg-[#FFFFFF] border-red-200 text-[#1A2433]',
    iconWrap: 'bg-red-50 text-red-700',
    Icon: AlertCircle,
  },
  warning: {
    container: 'bg-[#FFFFFF] border-amber-200 text-[#1A2433]',
    iconWrap: 'bg-amber-50 text-amber-700',
    Icon: AlertCircle,
  },
  info: {
    container: 'bg-[#FFFFFF] border-slate-200 text-[#1A2433]',
    iconWrap: 'bg-[#142B4A]/8 text-[#142B4A]',
    Icon: Info,
  },
};

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const idCounter = useRef(0);

  const dismiss = useCallback((id) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const showToast = useCallback(
    (message, options = {}) => {
      if (!message) return;
      const { tone = 'info', title = '', duration = 4200 } =
        typeof options === 'string' ? { tone: options } : options;
      const id = ++idCounter.current;
      setToasts((prev) => [...prev.slice(-3), { id, message, title, tone }]);
      if (duration > 0) {
        window.setTimeout(() => dismiss(id), duration);
      }
      return id;
    },
    [dismiss]
  );

  const value = useMemo(
    () => ({
      showToast,
      dismiss,
      success: (msg, opts) => showToast(msg, { ...(typeof opts === 'string' ? { title: opts } : opts), tone: 'success' }),
      error: (msg, opts) => showToast(msg, { ...(typeof opts === 'string' ? { title: opts } : opts), tone: 'error', duration: 5200 }),
      warning: (msg, opts) => showToast(msg, { ...(typeof opts === 'string' ? { title: opts } : opts), tone: 'warning' }),
      info: (msg, opts) => showToast(msg, { ...(typeof opts === 'string' ? { title: opts } : opts), tone: 'info' }),
    }),
    [dismiss, showToast]
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        aria-live="polite"
        aria-atomic="true"
        className="fixed bottom-5 right-5 z-[100] flex flex-col gap-2.5 w-[min(92vw,380px)] pointer-events-none"
      >
        {toasts.map((toast) => {
          const style = TONE_STYLES[toast.tone] || TONE_STYLES.info;
          const Icon = style.Icon;
          return (
            <div
              key={toast.id}
              role="status"
              className={`animate-toast-in pointer-events-auto flex items-start gap-3 p-3.5 rounded-xl border shadow-[0_14px_34px_-12px_rgba(20,43,74,0.22)] ${style.container}`}
            >
              <span className={`w-8 h-8 rounded-lg shrink-0 flex items-center justify-center ${style.iconWrap}`}>
                <Icon className="w-4 h-4" />
              </span>
              <div className="flex-1 min-w-0 pt-0.5">
                {toast.title && (
                  <p className="text-xs font-bold text-[#142B4A] mb-0.5">{toast.title}</p>
                )}
                <p className="text-xs text-[#334155] leading-relaxed break-words">{toast.message}</p>
              </div>
              <button
                type="button"
                onClick={() => dismiss(toast.id)}
                aria-label="Dismiss notification"
                className="p-1 rounded-md text-[#64748B] hover:text-[#142B4A] hover:bg-slate-100 transition-colors shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    return {
      showToast: () => {},
      dismiss: () => {},
      success: () => {},
      error: () => {},
      warning: () => {},
      info: () => {},
    };
  }
  return ctx;
}
