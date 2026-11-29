import {
  ASSET_NAME_MATCH_LIMIT,
  type Asset,
  type AssetNameMatches,
  type AssetPurgeResult,
  type TrashedAsset,
  type TrashedAssetList,
} from '@assetforge/contracts';
import type { AssetOperationHooks } from './asset-operation.js';
import { purgeTrashedAsset } from './asset-purge.js';
import { InvalidOperationError, NotFoundError } from './errors.js';
import { cancelJobsOnTrash, type PurgeFailureReport } from './file-trash-steps.js';
import type { JobControl } from './job-types.js';
import { cancelJob } from './jobs.js';
import { requireAsset, requireStoredAsset, TRASHED_ASSET_MESSAGE } from './require-asset.js';
import type { WorkspaceSession } from './session.js';

/** The refusal of a restore or purge of a live asset. */
const NOT_IN_TRASH = 'The asset is not in the trash';

/**
 * Moves a live asset to the trash. The waiting jobs of its files are cancelled (a waiting generation only while it
 * is still pending; a running one finishes), as are the waiting downloads into it (only while still pending, so one
 * that started meanwhile finishes); then the asset row is marked in one transaction. Nothing moves on disk, so the
 * storage need not be reachable.
 *
 * @param session the open workspace
 * @param control the job control that stops running jobs of the files
 * @param assetId the asset
 * @returns resolves once the asset is in the trash
 * @throws NotFoundError for an unknown asset; InvalidOperationError for one already in the trash
 */
export async function trashAsset(session: WorkspaceSession, control: JobControl, assetId: string): Promise<void> {
  await requireAsset(session, assetId);
  for (const fileId of await session.database.files.listIdsOfAsset(assetId)) {
    await cancelJobsOnTrash(session, control, fileId);
  }
  for (const job of await session.database.jobs.waitingDownloadsOfAsset(assetId)) {
    await cancelJob(session, control, job.id, { pendingOnly: true });
  }
  if (!(await session.database.assets.trash(assetId, session.now().toISOString()))) {
    throw new InvalidOperationError(TRASHED_ASSET_MESSAGE);
  }
}

/** The outcome of one asset of a batch: no error when it was trashed. */
export type AssetBatchItem = { assetId: string; error: Error | null };

/**
 * Moves several live assets to the trash, one after the other; each does what `trashAsset` does and a failure is
 * reported for its asset and never stops the next.
 *
 * @param session the open workspace
 * @param control the job control that stops running jobs of the files
 * @param assetIds the assets, in request order
 * @returns one item per asset, in request order: no error when trashed, otherwise the error
 */
export async function trashAssets(
  session: WorkspaceSession,
  control: JobControl,
  assetIds: readonly string[],
): Promise<AssetBatchItem[]> {
  const items: AssetBatchItem[] = [];
  for (const assetId of assetIds) {
    try {
      await trashAsset(session, control, assetId);
      items.push({ assetId, error: null });
    } catch (error) {
      items.push({ assetId, error: error instanceof Error ? error : new Error('Unexpected error', { cause: error }) });
    }
  }
  return items;
}

/**
 * An asset that must be in the trash.
 *
 * @param session the open workspace
 * @param assetId the asset
 * @returns resolves when it is in the trash
 * @throws NotFoundError for an unknown asset; InvalidOperationError for a live one
 */
async function requireTrashedAsset(session: WorkspaceSession, assetId: string): Promise<void> {
  const asset = await requireStoredAsset(session, assetId);
  if (asset.deletedAt === null) throw new InvalidOperationError(NOT_IN_TRASH);
}

/**
 * Takes an asset out of the trash with the files still attached to it; cancelled jobs are not started again.
 *
 * @param session the open workspace
 * @param assetId the asset
 * @returns the restored asset
 * @throws NotFoundError for an unknown asset; InvalidOperationError for a live one
 */
export async function restoreAsset(session: WorkspaceSession, assetId: string): Promise<Asset> {
  await requireTrashedAsset(session, assetId);
  const restored = await session.database.assets.restore(assetId, session.now().toISOString());
  if (restored !== null) return restored;
  // The asset changed between the check and the write.
  await requireTrashedAsset(session, assetId);
  throw new NotFoundError(`Asset ${assetId} does not exist`);
}

/**
 * Deletes an asset in the trash for good: every file still attached goes through the file trash and its purge,
 * then, when none is left, the asset row with everything it owns; the empty asset directory is removed last, best
 * effort. A purge that stops half-way leaves the asset in the trash, and running it again continues. A file whose
 * trash move succeeded but whose purge failed stays detached in the file trash (remembering the asset until the
 * asset row goes); it no longer holds the asset, so the next run deletes the asset.
 *
 * @param session the open workspace
 * @param control the job control that stops running jobs of the files
 * @param assetId the asset
 * @param onFailure called once per file that could not be purged, with its error, so the host can log the code
 * @param hooks progress and cancel of a running purge, if tracked
 * @returns whether the asset is gone, how many files could not be purged and whether a cancel stopped the purge
 * @throws NotFoundError for an unknown asset; InvalidOperationError for a live one
 */
export async function purgeAsset(
  session: WorkspaceSession,
  control: JobControl,
  assetId: string,
  onFailure?: PurgeFailureReport,
  hooks?: AssetOperationHooks,
): Promise<AssetPurgeResult> {
  await requireTrashedAsset(session, assetId);
  const { purged, failed, cancelled } = await purgeTrashedAsset(session, control, assetId, onFailure, hooks);
  return { purged, failed, cancelled };
}

/**
 * One page of the assets in the trash, newest deletion first.
 *
 * @param session the open workspace
 * @param page the offset and the limit
 * @returns the page and the total
 */
export function listTrashedAssets(
  session: WorkspaceSession,
  page: { offset: number; limit: number },
): Promise<TrashedAssetList> {
  return session.database.assets.listTrashed(page);
}

/**
 * One asset that is in the trash.
 *
 * @param session the open workspace
 * @param assetId the asset
 * @returns the asset as the trash lists it
 * @throws NotFoundError for an unknown asset or one that is not in the trash
 */
export async function getTrashedAsset(session: WorkspaceSession, assetId: string): Promise<TrashedAsset> {
  const found = await session.database.assets.getTrashed(assetId);
  if (found === null) throw new NotFoundError(NOT_IN_TRASH);
  return found;
}

/**
 * The number of assets in the trash.
 *
 * @param session the open workspace
 * @returns the count
 */
export function trashedAssetCount(session: WorkspaceSession): Promise<number> {
  return session.database.assets.countTrashed();
}

/**
 * The live assets whose name equals the typed one regardless of case and diacritics, for the same-name hint.
 *
 * @param session the open workspace
 * @param name the typed name; surrounding white space is ignored
 * @param excludeId an asset to leave out, such as the one being renamed
 * @returns at most `ASSET_NAME_MATCH_LIMIT` matches; none for an empty name
 */
export async function findAssetsByName(
  session: WorkspaceSession,
  name: string,
  excludeId?: string,
): Promise<AssetNameMatches> {
  const trimmed = name.trim();
  if (trimmed === '') return { matches: [] };
  return { matches: await session.database.assets.findByName(trimmed, ASSET_NAME_MATCH_LIMIT, excludeId) };
}
