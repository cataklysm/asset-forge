import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { FileRecord } from '@assetforge/contracts';
import { call, describeError } from './api';
import { chunksOf } from './batch-chunks';
import {
  backgroundDeleteMessage,
  backgroundDeleteTitle,
  EMPTY_TRASH_TOAST_TITLE,
  emptyTrashFailedMessage,
  emptyTrashMessage,
} from './labels/trash';
import type { View } from './nav';
import { useToast, type ToastInput } from './toast-context';
import { useTrash } from './trash-context';
import { runFileBatch } from './trash-actions';

// Deleting a selection in the background: the screen hands the files over and is free at once, the files go to the
// trash in requests of at most MAX_BATCH_IDS one after the other, lists still showing them reload after every
// request, and a toast reports the outcome and leads back to where the delete was started. Emptying the trash runs
// in the same queue, so it follows the deletes started before it.

/** Where a delete was started: the view a click on its toast opens, and its name in the toast. */
export interface DeleteOrigin {
  /** The view to open. */
  view: View;
  /** The name of the place, e.g. the asset's name or 'Inbox'. */
  place: string;
}

/** The background delete of the workspace. */
export interface FileDelete {
  /** Queues the files for the trash; files already queued are left out. */
  start(files: readonly FileRecord[], origin: DeleteOrigin): void;
  /** Adds a listener for the ids of every request that went through; answers the removal. */
  subscribe(listener: (ids: readonly string[]) => void): () => void;
}

/** Emptying the trash in the background. */
export interface TrashEmptying {
  /** Whether an empty is queued or running. */
  emptying: boolean;
  /** Queues emptying the trash; nothing while one is queued or running. */
  start(): void;
}

/** One queued delete. */
interface DeleteRun {
  /** The files, in selection order. */
  files: readonly FileRecord[];
  /** Where it was started. */
  origin: DeleteOrigin;
}

/** What a run reads and calls. */
interface RunnerDependencies {
  /** The ids queued or being deleted. */
  queued: Set<string>;
  /** The listeners for deleted ids. */
  listeners: Set<(ids: readonly string[]) => void>;
  /** Reads the trash count again. */
  refreshTrash(): void;
  /** Shows the outcome. */
  toast(toast: ToastInput): void;
  /** Opens a view through the leave guard. */
  navigate(view: View): void;
  /** Whether the provider is still mounted. */
  mounted(): boolean;
  /** Tells the provider whether an empty is queued or running. */
  setEmptying(emptying: boolean): void;
}

const FileDeleteContext = createContext<FileDelete>({ start: () => {}, subscribe: () => () => {} });
const TrashEmptyingContext = createContext<TrashEmptying>({ emptying: false, start: () => {} });

/**
 * Emptying the trash through the nearest provider.
 *
 * @returns whether an empty runs, and its start
 */
export function useTrashEmptying(): TrashEmptying {
  return useContext(TrashEmptyingContext);
}

/**
 * The background delete of the nearest provider.
 *
 * @returns the delete
 */
export function useFileDelete(): FileDelete {
  return useContext(FileDeleteContext);
}

/**
 * Calls `listener` with the ids of every request of a background delete that went through, while mounted.
 *
 * @param listener called with the deleted ids
 */
export function useFilesDeleted(listener: (ids: readonly string[]) => void): void {
  const { subscribe } = useFileDelete();
  const latest = useRef(listener);
  latest.current = listener;
  useEffect(() => subscribe((ids) => latest.current(ids)), [subscribe]);
}

/**
 * Deletes the files of one run in chunks and reports after each chunk; a failed request stops the run.
 *
 * @param run the run
 * @param dependencies the listeners, the trash count and the toast
 * @returns settles when the run ended; never rejects
 */
async function deleteRun(run: DeleteRun, dependencies: RunnerDependencies): Promise<void> {
  let deleted = 0;
  let failed = 0;
  let firstFailure: string | null = null;
  let stopped: string | null = null;
  for (const chunk of chunksOf(run.files)) {
    try {
      const { doneIds, failures } = await runFileBatch('files:trashMany', chunk);
      deleted += doneIds.length;
      failed += failures.length;
      firstFailure ??= failures[0]?.message ?? null;
      if (dependencies.mounted()) for (const listener of dependencies.listeners) listener(doneIds);
    } catch (caught) {
      stopped = describeError(caught);
      break;
    } finally {
      dependencies.refreshTrash();
    }
  }
  for (const file of run.files) dependencies.queued.delete(file.id);
  if (!dependencies.mounted()) return;
  const { place, view } = run.origin;
  dependencies.toast({
    message: backgroundDeleteMessage({ place, deleted, failed, firstFailure, stopped }),
    failed: failed > 0 || stopped !== null,
    activateTitle: backgroundDeleteTitle(place),
    onActivate: () => dependencies.navigate(view),
  });
}

/**
 * Empties the trash, reads its count again and reports the outcome in a toast that opens the trash.
 *
 * @param dependencies the trash count, the toast and the navigation
 * @param onSettled called once the request ended, before the toast
 * @returns settles when the empty ended; never rejects
 */
async function emptyRun(dependencies: RunnerDependencies, onSettled: () => void): Promise<void> {
  let outcome: ToastInput;
  try {
    const { purged, failed } = await call('trash:empty', {});
    outcome = { message: emptyTrashMessage(purged, failed), failed: failed > 0 };
  } catch (caught) {
    outcome = { message: emptyTrashFailedMessage(describeError(caught)), failed: true };
  }
  onSettled();
  dependencies.refreshTrash();
  if (!dependencies.mounted()) return;
  dependencies.toast({
    ...outcome,
    activateTitle: EMPTY_TRASH_TOAST_TITLE,
    onActivate: () => dependencies.navigate({ name: 'trash' }),
  });
}

/** Starts queued work. */
interface Runner {
  /** Queues a delete; files already queued are left out. */
  start(run: DeleteRun): void;
  /** Queues emptying the trash; nothing while one is queued. */
  empty(): void;
}

/**
 * Runs queued deletes and empties one after the other.
 *
 * @param dependencies the shared queue state
 * @returns the start functions
 */
function createRunner(dependencies: RunnerDependencies): Runner {
  let tail: Promise<void> = Promise.resolve();
  let emptyQueued = false;
  const settleEmpty = () => {
    emptyQueued = false;
    if (dependencies.mounted()) dependencies.setEmptying(false);
  };
  return {
    start: (run) => {
      const files = run.files.filter((file) => !dependencies.queued.has(file.id));
      if (files.length === 0) return;
      for (const file of files) dependencies.queued.add(file.id);
      tail = tail.then(() => deleteRun({ ...run, files }, dependencies));
    },
    empty: () => {
      if (emptyQueued) return;
      emptyQueued = true;
      dependencies.setEmptying(true);
      tail = tail.then(() => emptyRun(dependencies, settleEmpty));
    },
  };
}

/**
 * Keeps the background delete and the background empty of the open workspace.
 *
 * @param props opens a view through the leave guard, and the children
 * @returns the provider
 */
export function FileDeleteProvider({ onNavigate, children }: { onNavigate(view: View): void; children: ReactNode }) {
  const [emptying, setEmptying] = useState(false);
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
  const { value, empty } = useMemo(() => {
    const listeners = new Set<(ids: readonly string[]) => void>();
    const runner = createRunner({
      queued: new Set(),
      listeners,
      refreshTrash: () => latest.current.refreshTrash(),
      toast: (input) => latest.current.toast(input),
      navigate: (view) => latest.current.navigate(view),
      mounted: () => latest.current.mounted,
      setEmptying,
    });
    const fileDelete: FileDelete = {
      start: (files, origin) => runner.start({ files, origin }),
      subscribe: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
    return { value: fileDelete, empty: runner.empty };
  }, []);
  const emptyingValue = useMemo<TrashEmptying>(() => ({ emptying, start: empty }), [emptying, empty]);
  return (
    <FileDeleteContext.Provider value={value}>
      <TrashEmptyingContext.Provider value={emptyingValue}>{children}</TrashEmptyingContext.Provider>
    </FileDeleteContext.Provider>
  );
}
