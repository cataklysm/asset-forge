import type { AssetSummary } from '@assetforge/contracts';
import { call } from './api';
import { inChunks } from './batch-chunks';
import type { ResultFailure } from './components/ResultStrip';

// The per-item batch of the gallery: moving several assets to the trash and splitting the answer.

/** The answer of the batch, split. */
export interface AssetBatchOutcome {
  /** The ids that went through. */
  doneIds: string[];
  /** One failure per item with an error, in item order. */
  failures: ResultFailure[];
}

/**
 * Moves the assets to the trash, in requests of at most `MAX_BATCH_IDS`, and splits the per-item answer into the ids
 * that went through and one failure per item with an error, named by the asset's name. A failure of a whole request
 * rejects.
 *
 * @param assets the assets
 * @returns the ids that went through and the failures
 */
export async function trashAssets(assets: readonly AssetSummary[]): Promise<AssetBatchOutcome> {
  const names = new Map(assets.map((asset) => [asset.id, asset.name]));
  const items = await inChunks(
    assets.map((asset) => asset.id),
    async (assetIds) => (await call('assets:trashMany', { assetIds })).items,
  );
  const doneIds: string[] = [];
  const failures: ResultFailure[] = [];
  for (const item of items) {
    if (item.error === null) doneIds.push(item.assetId);
    else
      failures.push({ key: item.assetId, name: names.get(item.assetId) ?? item.assetId, message: item.error.message });
  }
  return { doneIds, failures };
}
