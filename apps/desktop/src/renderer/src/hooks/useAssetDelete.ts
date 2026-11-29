import { useEffect, useRef, useState } from 'react';
import type { AssetSummary } from '@assetforge/contracts';
import { describeError } from '../api';
import { trashAssets } from '../asset-batch';
import { batchResult, type BatchResult } from '../components/ResultStrip';
import { ASSETS_DELETED_VERB } from '../labels/asset-selection';
import { useTrash } from '../trash-context';
import { useToast } from '../toast-context';
import type { AssetSelectionController } from './useAssetSelection';
import type { PagedList } from './usePagedList';

// Deleting assets from the gallery: the batch and the Delete key.

/** What deleting reads. */
export interface AssetDeleteDependencies {
  /** The selection and its actions. */
  picks: AssetSelectionController;
  /** The displayed asset list. */
  paged: PagedList<AssetSummary>;
  /** True while an import runs; deleting does nothing then. */
  busy?: boolean;
}

/** The delete actions and their state. */
export interface AssetDelete {
  /** The outcome of the last batch; null for none. */
  result: BatchResult | null;
  /** Hides the outcome. */
  dismissResult(): void;
  /** Whether a batch runs. */
  deleting: boolean;
  /** Completed items and a cancellation request for a running batch. */
  progress: { done: number; total: number; cancelling: boolean } | null;
  /** Stops after the current request. */
  cancel(): void;
  /** Trashes assets; one batch at a time. */
  deleteAssets(assets: readonly AssetSummary[]): Promise<void>;
  /** The Delete key on an asset: the selection when the asset is in it, else the asset alone. */
  deleteKey(asset: AssetSummary): void;
}

/**
 * The delete actions of the gallery. The trashed assets leave the selection, the list and the trash count read again,
 * and failures are listed in the result.
 *
 * @param dependencies the selection, the list and the busy flag
 * @returns the actions and their state
 */
export function useAssetDelete(dependencies: AssetDeleteDependencies): AssetDelete {
  const { picks, busy = false } = dependencies;
  const trash = useTrash();
  const [result, setResult] = useState<BatchResult | null>(null);
  const running = useRef(false);
  const [deleting, setDeleting] = useState(false);
  const [progress, setProgress] = useState<AssetDelete['progress']>(null);
  const cancelled = useRef(false);
  useEffect(
    () => () => {
      cancelled.current = true;
    },
    [],
  );
  const toast = useToast();

  const run = async (assets: readonly AssetSummary[]) => {
    if (busy) return;
    if (running.current || assets.length === 0) return;
    cancelled.current = false;
    setProgress({ done: 0, total: assets.length, cancelling: false });
    await deleteBatch(assets, dependencies, trash.refresh, {
      running,
      setResult,
      setDeleting,
      control: {
        isCancelled: () => cancelled.current,
        onStep: (done, total, ids) => {
          picks.drop(ids);
          setProgress({ done, total, cancelling: cancelled.current });
        },
      },
      onFinished: (message, failed) => {
        setProgress(null);
        toast.show({ title: failed ? 'Some assets need attention' : 'Assets moved to trash', message, failed });
      },
    });
  };

  return {
    result,
    dismissResult: () => setResult(null),
    deleting,
    progress,
    cancel: () => {
      cancelled.current = true;
      setProgress((current) => (current === null ? null : { ...current, cancelling: true }));
    },
    deleteAssets: run,
    deleteKey: (asset) => {
      const selected = picks.selection.selected;
      void run(selected.has(asset.id) ? [...selected.values()] : [asset]);
    },
  };
}

/** The flags of a running batch. */
interface BatchState {
  running: { current: boolean };
  setResult(result: BatchResult | null): void;
  setDeleting(deleting: boolean): void;
  control: import('../asset-batch').AssetBatchControl;
  onFinished(message: string, failed: boolean): void;
}

/**
 * Moves assets to the trash without asking, one batch at a time: the trashed ones leave the selection, the list and
 * the trash count read again, and failures are listed in the result.
 *
 * @param assets the assets to trash
 * @param dependencies the selection and the list
 * @param refreshTrash reads the trash summary again
 * @param state the flags of the running batch
 */
async function deleteBatch(
  assets: readonly AssetSummary[],
  dependencies: AssetDeleteDependencies,
  refreshTrash: () => void,
  state: BatchState,
): Promise<void> {
  const { picks, paged } = dependencies;
  if (state.running.current) return;
  state.running.current = true;
  state.setDeleting(true);
  state.setResult(null);
  try {
    const outcome = await trashAssets(assets, state.control);
    picks.drop(outcome.doneIds);
    state.setResult(
      outcome.stopped !== null
        ? { title: outcome.stopped, failures: outcome.failures }
        : batchResult(outcome.doneIds.length, ASSETS_DELETED_VERB, outcome.failures),
    );
    const count = outcome.doneIds.length;
    state.onFinished(
      `${count} ${count === 1 ? 'asset' : 'assets'} moved to trash${outcome.cancelled ? ' · Cancelled' : ''}${outcome.failures.length > 0 ? ` · ${outcome.failures.length} failed` : ''}${outcome.stopped !== null ? ' · Operation stopped' : ''}`,
      outcome.failures.length > 0 || outcome.stopped !== null,
    );
  } catch (caught) {
    state.setResult({ title: describeError(caught), failures: [] });
    state.onFinished(describeError(caught), true);
  } finally {
    refreshTrash();
    paged.refresh();
    state.running.current = false;
    state.setDeleting(false);
  }
}
