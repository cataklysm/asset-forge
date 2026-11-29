import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ApiError, describeError } from '../api';
import { selectableFiles, failedSelectablePages } from '../components/file-browser-state';
import { batchResult, type BatchResult, type ResultFailure } from '../components/ResultStrip';
import { clickSelect, NO_SELECTION, selectAll, toggleSelect, type Selection } from '../selection';
import { useToast } from '../toast-context';
import type { TrashedTable } from './useTrashedTable';

/** A cancellable selection action shared by the asset and project trash tables. */
export function useTrashBatch<T extends { id: string; name: string }>(
  table: TrashedTable<T>,
  noun: 'assets' | 'projects',
  onChanged: () => void,
) {
  const [selection, setSelection] = useState<Selection<T>>(NO_SELECTION);
  const [selecting, setSelecting] = useState(false);
  const [selectRequest, setSelectRequest] = useState(0);
  const selectingRef = useRef(false);
  const [result, setResult] = useState<BatchResult | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number; cancelling: boolean } | null>(null);
  const running = useRef(false);
  const cancelled = useRef(false);
  const generation = useRef(0);
  const mounted = useRef(true);
  const latest = useRef({ table, onChanged });
  latest.current = { table, onChanged };
  const toast = useToast();
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      cancelled.current = true;
      generation.current += 1;
    };
  }, []);

  const clear = () => {
    generation.current += 1;
    setSelection(NO_SELECTION);
    setSelecting(false);
  };
  const toggle = (index: number, shift: boolean) => {
    if (running.current || selecting) return;
    generation.current += 1;
    const itemAt = (at: number) => latest.current.table.items[at] ?? null;
    setSelection((current) =>
      shift ? clickSelect(current, index, itemAt, { ctrl: true, shift: true }) : toggleSelect(current, index, itemAt),
    );
  };
  const selectEvery = async () => {
    if (running.current || selectingRef.current || table.list.pending) return;
    const request = ++generation.current;
    selectingRef.current = true;
    setSelecting(true);
    try {
      for (const page of failedSelectablePages(table.list.state)) table.list.retry(page);
      await table.list.loadThrough(Number.POSITIVE_INFINITY);
      if (!mounted.current || request !== generation.current) return;
      setSelectRequest(request);
    } catch {
      if (mounted.current) {
        setResult({ title: 'Could not select all items. Retry loading the list.', failures: [] });
        setSelecting(false);
      }
    } finally {
      selectingRef.current = false;
    }
  };
  useEffect(() => {
    if (selectRequest === 0) return;
    const { state, pending } = table.list;
    if (pending || state.total === null) return;
    if (selectRequest === generation.current && failedSelectablePages(state).length === 0)
      setSelection(selectAll(selectableFiles(state, state.total)));
    setSelectRequest(0);
    setSelecting(false);
  }, [selectRequest, table.list]);
  const run = async (items: readonly T[], verb: 'restored' | 'deleted', action: (item: T) => Promise<void>) => {
    if (running.current || items.length === 0 || selecting) return;
    running.current = true;
    cancelled.current = false;
    setResult(null);
    setProgress({ done: 0, total: items.length, cancelling: false });
    let done = 0;
    let handled = 0;
    let stopped: string | null = null;
    const completed = new Set<string>();
    const failures: ResultFailure[] = [];
    try {
      for (const item of items) {
        if (cancelled.current) break;
        try {
          await action(item);
          done += 1;
          completed.add(item.id);
        } catch (caught) {
          failures.push({ key: item.id, name: item.name, message: describeError(caught) });
          if (
            caught instanceof ApiError &&
            ['no_workspace_open', 'storage_unreachable', 'internal_error'].includes(caught.code)
          )
            stopped = describeError(caught);
        }
        handled += 1;
        if (mounted.current) setProgress({ done: handled, total: items.length, cancelling: cancelled.current });
        if (stopped !== null) break;
      }
    } finally {
      running.current = false;
      if (mounted.current) {
        setProgress(null);
        setSelection((current) => ({
          ...current,
          selected: new Map([...current.selected].filter(([id]) => !completed.has(id))),
          anchor: null,
        }));
        const interrupted = cancelled.current || stopped !== null;
        setResult(
          batchResult(done, verb, failures) ??
            (interrupted
              ? {
                  title: `${done} ${verb}. ${stopped ?? 'Cancelled; remaining items are still selected.'}`,
                  failures: [],
                }
              : null),
        );
        toast.show({
          title: interrupted
            ? 'Operation stopped'
            : failures.length > 0
              ? 'Some items need attention'
              : 'Selection processed',
          message: `${done} ${noun} ${verb}${failures.length > 0 ? ` · ${failures.length} failed` : ''}`,
          failed: failures.length > 0,
        });
        latest.current.table.list.refresh();
      }
      latest.current.onChanged();
    }
  };
  const cancel = () => {
    cancelled.current = true;
    setProgress((current) => (current === null ? null : { ...current, cancelling: true }));
  };
  const onKeyDown = (event: KeyboardEvent, askPurge: () => void) => {
    if (
      event.target instanceof HTMLElement &&
      event.target.closest('button, a, input:not([type="checkbox"]), textarea, select, [contenteditable="true"]')
    )
      return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
      event.preventDefault();
      void selectEvery();
    } else if (event.key === 'Escape' && !running.current) {
      event.preventDefault();
      clear();
    } else if (event.key === 'Delete' && !event.repeat && !event.shiftKey && !running.current && !selecting) {
      event.preventDefault();
      askPurge();
    }
  };
  const drop = (ids: readonly string[]) => {
    const removed = new Set(ids);
    setSelection((current) => ({
      selected: new Map([...current.selected].filter(([id]) => !removed.has(id))),
      anchor: null,
    }));
  };
  return {
    selection,
    selecting,
    result,
    progress,
    busy: progress !== null || selecting,
    clear,
    drop,
    toggle,
    selectAll: selectEvery,
    run,
    cancel,
    onKeyDown,
    dismissResult: () => setResult(null),
  };
}
