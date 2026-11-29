import type { AssetSummary } from '@assetforge/contracts';
import { call } from './api';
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
 * Moves the assets to the trash with one call and splits the per-item answer into the ids that went through and one
 * failure per item with an error, named by the asset's name. A failure of the whole call rejects.
 *
 * @param assets the assets, at most 1000
 * @returns the ids that went through and the failures
 */
export async function trashAssets(assets: readonly AssetSummary[]): Promise<AssetBatchOutcome> {
  const names = new Map(assets.map((asset) => [asset.id, asset.name]));
  const { items } = await call('assets:trashMany', { assetIds: assets.map((asset) => asset.id) });
  const doneIds: string[] = [];
  const failures: ResultFailure[] = [];
  for (const item of items) {
    if (item.error === null) doneIds.push(item.assetId);
    else
      failures.push({ key: item.assetId, name: names.get(item.assetId) ?? item.assetId, message: item.error.message });
  }
  return { doneIds, failures };
}
