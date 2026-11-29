import { useRef, useState, type MutableRefObject } from 'react';
import type { AssetSummary } from '@assetforge/contracts';
import { describeError } from '../api';
import { trashAssets } from '../asset-batch';
import { batchResult, type BatchResult } from '../components/ResultStrip';
import { ASSETS_DELETED_VERB } from '../labels/asset-selection';
import { useTrash } from '../trash-context';
import type { AssetSelectionController } from './useAssetSelection';
import type { PagedList } from './usePagedList';

// Deleting assets from the gallery: the batch, the Delete key and what follows a trash or a merge of the selection.

/** What deleting reads. */
export interface AssetDeleteDependencies {
  /** The selection and its actions. */
  picks: AssetSelectionController;
  /** The displayed asset list. */
  paged: PagedList<AssetSummary>;
  /** The selected asset as last seen; forgotten when it is trashed or merged. */
  lastSelected: MutableRefObject<AssetSummary | null>;
  /** Opens an asset. */
  onOpen(id: string): void;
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
  /** Trashes assets; one batch at a time. */
  deleteAssets(assets: readonly AssetSummary[]): Promise<void>;
  /** The Delete key on an asset: the selection when the asset is in it, else the asset alone. */
  deleteKey(asset: AssetSummary): void;
  /** The selected asset went to the trash: the selection is dropped and the list reads again. */
  afterTrashed(): void;
  /** The selected asset was merged away: the selection is dropped and the target opens. */
  afterMerged(targetId: string): void;
}

/**
 * The delete actions of the gallery. The trashed assets leave the selection, the list and the trash count read again,
 * and failures are listed in the result.
 *
 * @param dependencies the selection, the list and the opening of an asset
 * @returns the actions and their state
 */
export function useAssetDelete(dependencies: AssetDeleteDependencies): AssetDelete {
  const { picks, paged, lastSelected, onOpen, busy = false } = dependencies;
  const trash = useTrash();
  const [result, setResult] = useState<BatchResult | null>(null);
  const running = useRef(false);
  const [deleting, setDeleting] = useState(false);

  const run = async (assets: readonly AssetSummary[]) => {
    if (busy) return;
    await deleteBatch(assets, dependencies, trash.refresh, { running, setResult, setDeleting });
  };

  return {
    result,
    dismissResult: () => setResult(null),
    deleting,
    deleteAssets: run,
    deleteKey: (asset) => {
      const selected = picks.selection.selected;
      void run(selected.has(asset.id) ? [...selected.values()] : [asset]);
    },
    afterTrashed: () => {
      lastSelected.current = null;
      picks.clear();
      paged.refresh();
    },
    afterMerged: (targetId) => {
      lastSelected.current = null;
      picks.clear();
      onOpen(targetId);
    },
  };
}

/** The flags of a running batch. */
interface BatchState {
  running: { current: boolean };
  setResult(result: BatchResult | null): void;
  setDeleting(deleting: boolean): void;
}

/**
 * Moves assets to the trash without asking, one batch at a time: the trashed ones leave the selection, the list and
 * the trash count read again, and failures are listed in the result.
 *
 * @param assets the assets to trash
 * @param dependencies the selection, the list and the last seen asset
 * @param refreshTrash reads the trash summary again
 * @param state the flags of the running batch
 */
async function deleteBatch(
  assets: readonly AssetSummary[],
  dependencies: AssetDeleteDependencies,
  refreshTrash: () => void,
  state: BatchState,
): Promise<void> {
  const { picks, paged, lastSelected } = dependencies;
  if (state.running.current) return;
  state.running.current = true;
  state.setDeleting(true);
  state.setResult(null);
  try {
    const outcome = await trashAssets(assets);
    if (lastSelected.current !== null && outcome.doneIds.includes(lastSelected.current.id)) {
      lastSelected.current = null;
    }
    picks.drop(outcome.doneIds);
    state.setResult(batchResult(outcome.doneIds.length, ASSETS_DELETED_VERB, outcome.failures));
    refreshTrash();
    paged.refresh();
  } catch (caught) {
    state.setResult({ title: describeError(caught), failures: [] });
  } finally {
    state.running.current = false;
    state.setDeleting(false);
  }
}
