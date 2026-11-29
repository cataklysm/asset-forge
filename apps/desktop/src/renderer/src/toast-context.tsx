import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { FOCUS } from './ui';
import { ArrowUpRight, CircleCheck, CircleAlert, X } from 'lucide-react';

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
  /** A short heading above the message. */
  title?: string;
  /** Label of the optional navigation action. */
  actionLabel?: string;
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
        aria-label="Notifications"
        className="pointer-events-none fixed bottom-5 right-5 z-50 flex w-[380px] max-w-[calc(100vw-2.5rem)] flex-col items-stretch gap-3"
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
  const failed = toast.failed === true;
  const Icon = failed ? CircleAlert : CircleCheck;
  const title = toast.title ?? (failed ? 'Action needs attention' : 'Completed');
  return (
    <div
      role={failed ? 'alert' : undefined}
      className={`pointer-events-auto relative flex items-start gap-3 overflow-hidden rounded-xl border bg-surface p-4 shadow-[0_12px_40px_#0008] ${failed ? 'border-danger/35' : 'border-line-strong/70'} ${toast.leaving ? 'toast-leave' : 'toast-enter'}`}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
      }}
    >
      <span
        className={`mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full ${failed ? 'bg-danger/10 text-danger' : 'bg-accent/10 text-accent'}`}
      >
        <Icon size={18} aria-hidden />
      </span>
      <div className="min-w-0 flex-1 pr-4">
        <p className="mb-1 text-sm font-semibold text-text">{title}</p>
        <button
          type="button"
          title={toast.onActivate === undefined ? undefined : toast.activateTitle}
          aria-label={toast.message}
          className={`block w-full rounded-sm text-left text-sm leading-relaxed text-muted [overflow-wrap:anywhere] ${toast.onActivate !== undefined ? 'hover:text-text' : ''} ${FOCUS}`}
          onClick={() => {
            toast.onActivate?.();
            onLeave();
          }}
        >
          {toast.message}
          {toast.onActivate !== undefined && (
            <span aria-hidden className="mt-2 flex items-center gap-1 text-xs font-medium text-accent">
              {toast.actionLabel ?? 'View details'}
              <ArrowUpRight size={13} />
            </span>
          )}
        </button>
      </div>
      <button
        type="button"
        aria-label="Dismiss notification"
        title="Dismiss notification"
        className={`absolute right-2 top-2 flex size-7 items-center justify-center rounded-control text-muted hover:bg-raised hover:text-text ${FOCUS}`}
        onClick={onLeave}
      >
        <X size={15} aria-hidden />
      </button>
    </div>
  );
}
