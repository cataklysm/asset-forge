import { useCallback, useEffect, useRef, useState } from 'react';
import type { AssetOperationProgress } from '@assetforge/contracts';
import { call } from '../api';
import { startPolling } from '../poller';

// The progress of the one running asset merge or purge, polled while the screen's call is pending.

/** How often the progress is asked for while an operation runs. */
export const ASSET_OPERATION_POLL_MS = 500;

/** What a screen shows of its running merge or purge. */
export interface AssetOperationState {
  /** The last known progress; null while inactive and until the first answer that holds one. */
  progress: AssetOperationProgress | null;
  /** Asks the main process to stop the running operation after its current file. */
  cancel(): void;
  /**
   * True once a cancel was requested for the running operation; turned back only when the answer
   * `cancelling: false` (or a failure) arrives while that operation still runs.
   */
  cancelRequested: boolean;
}

/** The activation a cancel belongs to; an answer that arrives after it ended is ignored. */
interface Run {
  active: boolean;
  id: number;
  requested: boolean;
}

/**
 * While `active` (the screen's merge or purge call is pending), asks `assets:operationProgress` every
 * `ASSET_OPERATION_POLL_MS`, one request at a time. A failed request keeps the last value; inactive resets the
 * progress to null and a new activation resets the cancel.
 *
 * @param active whether the screen's merge or purge call is pending
 * @returns the progress, the cancel and whether a cancel was requested
 */
export function useAssetOperation(active: boolean): AssetOperationState {
  const [progress, setProgress] = useState<AssetOperationProgress | null>(null);
  const [cancelRequested, setCancelRequested] = useState(false);
  const run = useRef<Run>({ active, id: 0, requested: false });
  // Reset while rendering, so that the first render of a new operation never shows the last one's cancel.
  const [seenActive, setSeenActive] = useState(active);
  if (seenActive !== active) {
    setSeenActive(active);
    if (active) setCancelRequested(false);
  }

  useEffect(() => {
    run.current = { active, id: run.current.id + 1, requested: false };
    if (!active) {
      setProgress(null);
      return;
    }
    return startPolling(
      () => call('assets:operationProgress', {}),
      (next) => setProgress(next === null || !run.current.requested ? next : { ...next, cancelling: true }),
      ASSET_OPERATION_POLL_MS,
    );
  }, [active]);

  const cancel = useCallback(() => requestCancel(run.current, run, setCancelRequested, setProgress), []);
  return { progress: active ? progress : null, cancel, cancelRequested };
}

/**
 * Marks the running operation as cancelling and tells the main process; the mark reverts when the main process
 * answers that nothing is cancelling or the call fails, while the same operation still runs.
 *
 * @param current the activation at the time of the click
 * @param run the live activation, read again when an answer arrives
 * @param setCancelRequested sets the cancel flag
 * @param setProgress sets the progress
 */
function requestCancel(
  current: Run,
  run: { current: Run },
  setCancelRequested: (value: boolean) => void,
  setProgress: (update: (value: AssetOperationProgress | null) => AssetOperationProgress | null) => void,
): void {
  if (!current.active) return;
  const id = current.id;
  current.requested = true;
  setCancelRequested(true);
  setProgress((value) => (value === null ? null : { ...value, cancelling: true }));
  const refused = () => {
    if (run.current.id !== id) return;
    run.current.requested = false;
    setCancelRequested(false);
  };
  call('assets:cancelOperation', {}).then(({ cancelling }) => {
    if (!cancelling) refused();
  }, refused);
}
