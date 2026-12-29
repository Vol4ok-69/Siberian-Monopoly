import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import './style/Toast.css';

export type ToastVariant = 'info' | 'rare' | 'global' | 'warn' | 'trade';

export interface ToastInput {
  variant?: ToastVariant;
  title?: string;
  message: string;
  durationMs?: number;
}

interface ToastItem {
  id: number;
  variant: ToastVariant;
  title?: string;
  message: string;
  durationMs: number;
}

interface ToastApi {
  show: (input: string | ToastInput) => void;
  dismiss: (id: number) => void;
}

const DEFAULT_TOAST_TIMEOUT_MS = 5000;
const MAX_VISIBLE_TOASTS = 4;

const ToastContext = createContext<ToastApi>({
  show: () => {},
  dismiss: () => {},
});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const nextId = useRef(0);
  const timersRef = useRef<Map<number, number>>(new Map());
  const reduced = useReducedMotion() ?? false;

  const clearTimer = useCallback((id: number) => {
    const handle = timersRef.current.get(id);
    if (handle !== undefined) {
      window.clearTimeout(handle);
      timersRef.current.delete(id);
    }
  }, []);

  const dismiss = useCallback((id: number) => {
    clearTimer(id);
    setToasts((prev) => prev.filter((toast) => toast.id !== id));
  }, [clearTimer]);

  const show = useCallback((input: string | ToastInput) => {
    const normalized: ToastInput = typeof input === 'string' ? { message: input } : input;
    const id = nextId.current;
    nextId.current += 1;
    const durationMs = normalized.durationMs ?? DEFAULT_TOAST_TIMEOUT_MS;
    const item: ToastItem = {
      id,
      variant: normalized.variant ?? 'info',
      title: normalized.title,
      message: normalized.message,
      durationMs,
    };

    setToasts((prev) => {
      const next = [...prev, item];
      if (next.length > MAX_VISIBLE_TOASTS) {
        const evicted = next.slice(0, next.length - MAX_VISIBLE_TOASTS);
        for (const old of evicted) {
          clearTimer(old.id);
        }
        return next.slice(-MAX_VISIBLE_TOASTS);
      }
      return next;
    });

    const handle = window.setTimeout(() => {
      timersRef.current.delete(id);
      setToasts((prev) => prev.filter((toast) => toast.id !== id));
    }, durationMs);
    timersRef.current.set(id, handle);
  }, [clearTimer]);

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const handle of timers.values()) {
        window.clearTimeout(handle);
      }
      timers.clear();
    };
  }, []);

  const api = useMemo<ToastApi>(() => ({ show, dismiss }), [show, dismiss]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="toast__container" aria-live="polite">
        <AnimatePresence>
          {toasts.map((toast) => (
            <motion.div
              key={toast.id}
              className={`toast toast--${toast.variant}`}
              role="status"
              initial={reduced ? false : { opacity: 0, x: 24 }}
              animate={reduced ? {} : { opacity: 1, x: 0 }}
              exit={reduced ? {} : { opacity: 0, x: 24 }}
              transition={{ duration: 0.2, ease: 'easeOut' }}
            >
              <div className="toast__content">
                {toast.title ? <div className="toast__title">{toast.title}</div> : null}
                <div className="toast__message">{toast.message}</div>
              </div>
              <button
                type="button"
                className="toast__close"
                aria-label="Закрыть уведомление"
                onClick={() => dismiss(toast.id)}
              >
                ×
              </button>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  return useContext(ToastContext);
}
