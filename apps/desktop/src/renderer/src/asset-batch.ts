import type { AssetSummary } from '@assetforge/contracts';
import { call, describeError } from './api';
import { chunksOf } from './batch-chunks';
import type { ResultFailure } from './components/ResultStrip';

// The per-item batch of the gallery: moving several assets to the trash and splitting the answer.

/** The answer of the batch, split. */
export interface AssetBatchOutcome {
  /** The ids that went through. */
  doneIds: string[];
  /** One failure per item with an error, in item order. */
  failures: ResultFailure[];
  /** An error that stopped later chunks, preserving earlier results. */
  stopped: string | null;
  /** Whether the caller stopped before the next chunk. */
  cancelled: boolean;
}

/** Progress and cancellation between small asset requests. */
export interface AssetBatchControl {
  onStep(done: number, total: number, doneIds: string[]): void;
  isCancelled(): boolean;
}

/**
 * Moves the assets to the trash, in requests of at most `MAX_BATCH_IDS`, and splits the per-item answer into the ids
 * that went through and one failure per item with an error, named by the asset's name. A failure of a whole request
 * rejects.
 *
 * @param assets the assets
 * @returns the ids that went through and the failures
 */
export async function trashAssets(
  assets: readonly AssetSummary[],
  control?: AssetBatchControl,
): Promise<AssetBatchOutcome> {
  const names = new Map(assets.map((asset) => [asset.id, asset.name]));
  const doneIds: string[] = [];
  const failures: ResultFailure[] = [];
  let handled = 0;
  for (const assetIds of chunksOf(
    assets.map((asset) => asset.id),
    50,
  )) {
    if (control?.isCancelled()) return { doneIds, failures, stopped: null, cancelled: true };
    try {
      const { items } = await call('assets:trashMany', { assetIds });
      const completed: string[] = [];
      for (const item of items) {
        if (item.error === null) {
          doneIds.push(item.assetId);
          completed.push(item.assetId);
        } else
          failures.push({
            key: item.assetId,
            name: names.get(item.assetId) ?? item.assetId,
            message: item.error.message,
          });
      }
      handled += assetIds.length;
      control?.onStep(handled, assets.length, completed);
    } catch (caught) {
      return { doneIds, failures, stopped: describeError(caught), cancelled: false };
    }
  }
  return { doneIds, failures, stopped: null, cancelled: false };
}
