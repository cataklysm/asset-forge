import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { EMPTY_TRASH_TOAST_TITLE, emptyTrashMessage } from './labels/trash';
import type { View } from './nav';
import { useToast, type ToastInput } from './toast-context';
import { useTrash } from './trash-context';
import { emptyTrashInSteps, type EmptyProgress } from './trash-empty-steps';

// Emptying the trash in the background with visible progress: after the confirmation the screen is free, the run
// waits for the deletes queued before it, then deletes step by step; the trash lists and the count are read again
// while it runs (at most every EMPTY_RELOAD_GAP_MS), a bar shows how far it got and Cancel stops it after the
// current step. A toast reports the outcome and opens the trash.

/** The shortest gap between two reloads of the trash while an empty runs. */
export const EMPTY_RELOAD_GAP_MS = 500;

/** Emptying the trash in the background. */
export interface TrashEmptying {
  /** How far the running empty got; null while none is queued or running. */
  progress: EmptyProgress | null;
  /** Queues emptying the trash; nothing while one is queued or running. */
  start(): void;
  /** Stops the running empty after the current step. */
  cancel(): void;
  /** Adds a listener for every change of the trash the empty made; answers the removal. */
  subscribe(listener: () => void): () => void;
}

const TrashEmptyingContext = createContext<TrashEmptying>({
  progress: null,
  start: () => {},
  cancel: () => {},
  subscribe: () => () => {},
});

/**
 * Emptying the trash through the nearest provider.
 *
 * @returns the progress, start, cancel and the change subscription
 */
export function useTrashEmptying(): TrashEmptying {
  return useContext(TrashEmptyingContext);
}

/**
 * Calls `listener` whenever a background empty changed the trash, while mounted.
 *
 * @param listener called after the changes
 */
export function useTrashEmptied(listener: () => void): void {
  const { subscribe } = useTrashEmptying();
  const latest = useRef(listener);
  latest.current = listener;
  useEffect(() => subscribe(() => latest.current()), [subscribe]);
}

/** What the empty control reads and calls. */
interface ControlDependencies {
  /** Queues work behind the background deletes. */
  enqueue(task: () => Promise<void>): void;
  /** Shows the progress. */
  setProgress(update: (current: EmptyProgress | null) => EmptyProgress | null): void;
  /** Reads the trash count again. */
  refreshTrash(): void;
  /** Shows the outcome. */
  toast(toast: ToastInput): void;
  /** Opens a view through the leave guard. */
  navigate(view: View): void;
  /** Whether the provider is still mounted. */
  mounted(): boolean;
  /** The current time in milliseconds. */
  now(): number;
}

/** The state of one control. */
interface ControlState {
  queued: boolean;
  cancelled: boolean;
  lastReload: number;
  /** A reload put off because the last one was too recent. */
  timer: ReturnType<typeof setTimeout> | null;
  listeners: Set<() => void>;
}

/**
 * Reads the trash again, at most every `EMPTY_RELOAD_GAP_MS` unless forced; a reload that comes too soon is put off
 * until the gap has passed, so the last change of a run of steps is always shown.
 *
 * @param state the control state
 * @param dependencies the trash count and the clock
 * @param force whether to read again at once
 */
function reloadTrash(state: ControlState, dependencies: ControlDependencies, force: boolean): void {
  const wait = state.lastReload + EMPTY_RELOAD_GAP_MS - dependencies.now();
  if (!force && wait > 0) {
    state.timer ??= setTimeout(() => {
      state.timer = null;
      reloadTrash(state, dependencies, true);
    }, wait);
    return;
  }
  if (state.timer !== null) clearTimeout(state.timer);
  state.timer = null;
  state.lastReload = dependencies.now();
  if (!dependencies.mounted()) return;
  dependencies.refreshTrash();
  for (const listener of state.listeners) listener();
}

/**
 * Runs one empty and reports its outcome.
 *
 * @param state the control state
 * @param dependencies the progress, the reloads, the toast and the navigation
 * @returns settles when the empty ended; never rejects
 */
async function runEmpty(state: ControlState, dependencies: ControlDependencies): Promise<void> {
  const outcome = await emptyTrashInSteps({
    onStep: (done, total) => {
      if (dependencies.mounted()) dependencies.setProgress(() => ({ done, total, cancelling: state.cancelled }));
      reloadTrash(state, dependencies, false);
    },
    isCancelled: () => state.cancelled,
  });
  state.queued = false;
  if (dependencies.mounted()) dependencies.setProgress(() => null);
  reloadTrash(state, dependencies, true);
  if (!dependencies.mounted()) return;
  dependencies.toast({
    title: outcome.cancelled ? 'Emptying cancelled' : 'Trash cleanup',
    actionLabel: 'Open trash',
    message: emptyTrashMessage(outcome),
    failed: outcome.failed > 0 || outcome.stopped !== null,
    activateTitle: EMPTY_TRASH_TOAST_TITLE,
    onActivate: () => dependencies.navigate({ name: 'trash' }),
  });
}

/**
 * The start, cancel and subscription of the background empty.
 *
 * @param dependencies the queue, the progress, the reloads, the toast and the navigation
 * @returns the control
 */
function createEmptyControl(dependencies: ControlDependencies): Omit<TrashEmptying, 'progress'> {
  const state: ControlState = { queued: false, cancelled: false, lastReload: 0, timer: null, listeners: new Set() };
  return {
    start: () => {
      if (state.queued) return;
      state.queued = true;
      state.cancelled = false;
      dependencies.setProgress(() => ({ done: 0, total: 0, cancelling: false }));
      dependencies.enqueue(() => runEmpty(state, dependencies));
    },
    cancel: () => {
      if (!state.queued) return;
      state.cancelled = true;
      dependencies.setProgress((current) => (current === null ? null : { ...current, cancelling: true }));
    },
    subscribe: (listener) => {
      state.listeners.add(listener);
      return () => state.listeners.delete(listener);
    },
  };
}

/** The props of the provider. */
interface Props {
  /** Queues work behind the background deletes. */
  enqueue(task: () => Promise<void>): void;
  /** Opens a view through the leave guard. */
  onNavigate(view: View): void;
  children: ReactNode;
}

/**
 * Keeps the background empty of the open workspace.
 *
 * @param props the shared queue, the navigation and the children
 * @returns the provider
 */
export function TrashEmptyProvider({ enqueue, onNavigate, children }: Props) {
  const [progress, setProgress] = useState<EmptyProgress | null>(null);
  const trash = useTrash();
  const toast = useToast();
  const latest = useRef({ refreshTrash: trash.refresh, toast: toast.show, navigate: onNavigate, mounted: true });
  latest.current = { ...latest.current, refreshTrash: trash.refresh, toast: toast.show, navigate: onNavigate };
  useEffect(() => {
    latest.current.mounted = true;
    return () => {
      latest.current.mounted = false;
    };
  }, []);
  const control = useMemo(
    () =>
      createEmptyControl({
        enqueue,
        setProgress,
        refreshTrash: () => latest.current.refreshTrash(),
        toast: (input) => latest.current.toast(input),
        navigate: (view) => latest.current.navigate(view),
        mounted: () => latest.current.mounted,
        now: () => Date.now(),
      }),
    [enqueue],
  );
  const value = useMemo<TrashEmptying>(() => ({ progress, ...control }), [progress, control]);
  return <TrashEmptyingContext.Provider value={value}>{children}</TrashEmptyingContext.Provider>;
}
