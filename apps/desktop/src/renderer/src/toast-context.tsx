import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { FOCUS } from './ui';

// Short notices in the bottom right corner: each slides in from below, stays about five seconds (longer while the
// pointer or the focus is on it) and leads to where it came from when clicked.

/** How long a toast stays. */
export const TOAST_DURATION_MS = 5000;
/** How long a leaving toast fades before it is removed. */
export const TOAST_LEAVE_MS = 180;
/** The most toasts shown at once; a new one drops the oldest. */
export const MAX_TOASTS = 4;

/** What a toast shows and does. */
export interface ToastInput {
  /** The text of the toast. */
  message: string;
  /** Whether it reports a failure; it is then announced at once. */
  failed?: boolean;
  /** Called when the toast is clicked; without it a click only closes the toast. */
  onActivate?(): void;
  /** Tooltip of a toast with `onActivate`. */
  activateTitle?: string;
}

/** A shown toast. */
interface Toast extends ToastInput {
  /** Unique within the provider. */
  id: number;
  /** Whether it fades out. */
  leaving: boolean;
}

/** Shows toasts. */
export interface ToastApi {
  /** Shows a toast. */
  show(toast: ToastInput): void;
}

const ToastContext = createContext<ToastApi>({ show: () => {} });

/**
 * The toast API of the nearest provider; outside one, showing does nothing.
 *
 * @returns the API
 */
export function useToast(): ToastApi {
  return useContext(ToastContext);
}

/**
 * Keeps the shown toasts and renders them over its children.
 *
 * @param props the children
 * @returns the children and the toast region
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);
  const show = useCallback((toast: ToastInput) => {
    const id = nextId.current++;
    setToasts((current) => [...current, { ...toast, id, leaving: false }].slice(-MAX_TOASTS));
  }, []);
  const leave = useCallback(
    (id: number) =>
      setToasts((current) => current.map((toast) => (toast.id === id ? { ...toast, leaving: true } : toast))),
    [],
  );
  const remove = useCallback((id: number) => setToasts((current) => current.filter((toast) => toast.id !== id)), []);
  const api = useMemo(() => ({ show }), [show]);
  return (
    <ToastContext.Provider value={api}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed bottom-4 right-4 z-50 flex w-80 max-w-[calc(100vw-2rem)] flex-col items-stretch gap-2"
      >
        {toasts.map((toast) => (
          <ToastItem key={toast.id} toast={toast} onLeave={() => leave(toast.id)} onGone={() => remove(toast.id)} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

/**
 * Runs the timers of one toast: it leaves after `TOAST_DURATION_MS` unless held, and is removed after the fade.
 *
 * @param toast the toast
 * @param held whether the pointer or the focus is on it
 * @param onLeave starts the fade
 * @param onGone removes the toast
 */
function useToastTimers(toast: Toast, held: boolean, onLeave: () => void, onGone: () => void): void {
  // The callbacks are new on every render; the timers must not restart because of that.
  const latest = useRef({ onLeave, onGone });
  latest.current = { onLeave, onGone };
  const leaving = toast.leaving;
  useEffect(() => {
    if (held || leaving) return;
    const timer = window.setTimeout(() => latest.current.onLeave(), TOAST_DURATION_MS);
    return () => window.clearTimeout(timer);
  }, [held, leaving]);
  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(() => latest.current.onGone(), TOAST_LEAVE_MS);
    return () => window.clearTimeout(timer);
  }, [leaving]);
}

/**
 * One toast: a button that runs its action and closes; a failure is announced at once (`alert`), anything else
 * through the polite region around it.
 *
 * @param props the toast, the fade start and the removal
 * @returns the toast
 */
function ToastItem({ toast, onLeave, onGone }: { toast: Toast; onLeave(): void; onGone(): void }) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  useToastTimers(toast, hovered || focused, onLeave, onGone);
  const border = toast.failed === true ? 'border-danger' : 'border-line-strong';
  return (
    <div role={toast.failed === true ? 'alert' : undefined} className="pointer-events-auto flex flex-col">
      <button
        type="button"
        title={toast.onActivate === undefined ? undefined : toast.activateTitle}
        className={`rounded-control border ${border} bg-raised px-4 py-3 text-left text-sm text-text shadow-lg hover:border-accent ${FOCUS} ${toast.leaving ? 'toast-leave' : 'toast-enter'}`}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onClick={() => {
          toast.onActivate?.();
          onLeave();
        }}
      >
        {toast.message}
      </button>
    </div>
  );
}
