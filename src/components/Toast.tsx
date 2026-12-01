import React, { createContext, useCallback, useContext, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Check, Info, X } from 'lucide-react';

interface ToastItem {
  id: string;
  message: string;
  tone?: 'default' | 'success' | 'error';
}

interface ToastContextValue {
  showToast: (message: string, tone?: 'default' | 'success' | 'error') => void;
}

const ToastContext = createContext<ToastContextValue>({ showToast: () => {} });

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const showToast = useCallback((message: string, tone: 'default' | 'success' | 'error' = 'default') => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-2), { id, message, tone }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3400);
  }, []);

  const dismiss = (id: string) => setToasts((prev) => prev.filter((t) => t.id !== id));

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed bottom-6 right-6 z-[90] flex flex-col items-end gap-2"
      >
        <AnimatePresence>
          {toasts.map((t) => (
            <motion.div
              key={t.id}
              initial={{ opacity: 0, y: 12, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.98 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
              className={`pointer-events-auto flex items-center gap-3 rounded-lg border px-4 py-2.5 text-sm shadow-lg backdrop-blur-md ${
                t.tone === 'error'
                  ? 'border-[#9F4A54]/40 bg-[#FAF8F5]/95 text-[#8A2F3A] dark:bg-[#181416]/95 dark:text-[#F0A3AC]'
                  : 'border-[#E6E0D6] bg-[#FAF8F5]/95 text-[#181715] dark:border-[#26262A] dark:bg-[#141416]/95 dark:text-[#F5F3EE]'
              }`}
            >
              {t.tone === 'success' ? (
                <Check className="h-4 w-4 shrink-0 text-[#15803D] dark:text-[#34D399]" />
              ) : (
                <Info className="h-4 w-4 shrink-0 text-[#6E685F] dark:text-[#9A958C]" />
              )}
              <span className="max-w-xs leading-snug">{t.message}</span>
              <button
                type="button"
                onClick={() => dismiss(t.id)}
                className="ml-1 text-[#6E685F] hover:text-[#181715] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]"
                aria-label="Dismiss notification"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}
