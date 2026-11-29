import {
  ASSET_NAME_MATCH_LIMIT,
  type Asset,
  type AssetNameMatches,
  type AssetPurgeResult,
  type TrashedAssetList,
} from '@assetforge/contracts';
import { InvalidOperationError, NotFoundError } from './errors.js';
import { cancelJobsOnTrash, purgeAttachedFile } from './file-trash-steps.js';
import type { JobControl } from './job-types.js';
import { cancelJob } from './jobs.js';
import { assetDirectoryPath } from './paths.js';
import { requireAsset, requireStoredAsset, TRASHED_ASSET_MESSAGE } from './require-asset.js';
import type { WorkspaceSession } from './session.js';

/** The refusal of a restore or purge of a live asset. */
const NOT_IN_TRASH = 'The asset is not in the trash';

/** A purge failure report: the id of the file and its error. */
type PurgeFailureReport = (fileId: string, error: Error) => void;

/** What one asset purge did: whether the asset is gone, and how many of its files were purged or failed. */
export interface AssetPurgeCount {
  purged: boolean;
  purgedFiles: number;
  failed: number;
}

/**
 * Moves a live asset to the trash. The waiting jobs of its files are cancelled (a waiting generation only while it
 * is still pending; a running one finishes), as are the waiting downloads into it; then the asset row is marked in
 * one transaction. Nothing moves on disk, so the storage need not be reachable.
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
    await cancelJob(session, control, job.id);
  }
  if (!(await session.database.assets.trash(assetId, session.now().toISOString()))) {
    throw new InvalidOperationError(TRASHED_ASSET_MESSAGE);
  }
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
 * effort. A purge that stops half-way leaves the asset in the trash, and running it again continues.
 *
 * @param session the open workspace
 * @param control the job control that stops running jobs of the files
 * @param assetId the asset
 * @param onFailure called once per file that could not be purged, with its error, so the host can log the code
 * @returns whether the asset is gone and how many files could not be purged
 * @throws NotFoundError for an unknown asset; InvalidOperationError for a live one
 */
export async function purgeAsset(
  session: WorkspaceSession,
  control: JobControl,
  assetId: string,
  onFailure?: PurgeFailureReport,
): Promise<AssetPurgeResult> {
  await requireTrashedAsset(session, assetId);
  const { purged, failed } = await purgeTrashedAsset(session, control, assetId, onFailure);
  return { purged, failed };
}

/**
 * The purge of an asset in the trash as `emptyTrash` counts it. Never rejects: an asset that is gone or no longer
 * in the trash counts as not purged, a failure of the final write too.
 *
 * @param session the open workspace
 * @param control the job control that stops running jobs of the files
 * @param assetId the asset
 * @param onFailure called once per file that could not be purged
 * @returns whether the asset is gone and how many of its files were purged or failed
 */
export async function purgeTrashedAsset(
  session: WorkspaceSession,
  control: JobControl,
  assetId: string,
  onFailure?: PurgeFailureReport,
): Promise<AssetPurgeCount> {
  const count: AssetPurgeCount = { purged: false, purgedFiles: 0, failed: 0 };
  for (const fileId of await session.database.files.listIdsOfAsset(assetId)) {
    await purgeOneFile(session, control, { assetId, fileId }, count, onFailure);
  }
  if (count.failed > 0) return count;
  count.purged = await session.database.assets.purge(assetId).then(
    (outcome) => outcome === 'purged',
    () => false,
  );
  if (count.purged) await removeAssetDirectory(session, assetId);
  return count;
}

/**
 * Purges one file of an asset being purged and counts the outcome. A file that no longer belongs to the asset
 * counts as neither purged nor failed.
 *
 * @param session the open workspace
 * @param control the job control that stops running jobs of the file
 * @param item the asset being purged and its attached file
 * @param count the counts so far, updated in place
 * @param onFailure called when the file could not be purged
 * @returns resolves once counted; never rejects
 */
async function purgeOneFile(
  session: WorkspaceSession,
  control: JobControl,
  item: { assetId: string; fileId: string },
  count: AssetPurgeCount,
  onFailure: PurgeFailureReport | undefined,
): Promise<void> {
  const { fileId } = item;
  try {
    if (await purgeAttachedFile(session, control, item.assetId, fileId)) count.purgedFiles++;
  } catch (error) {
    // A row that is already gone left the asset as asked.
    if (error instanceof NotFoundError) return;
    count.failed++;
    try {
      onFailure?.(fileId, error instanceof Error ? error : new Error(String(error)));
    } catch {
      // A failing report never changes the outcome of the purge.
    }
  }
}

/**
 * Removes the directory of an asset once nothing lies in it; best effort.
 *
 * @param session the open workspace
 * @param assetId the asset that is gone
 * @returns resolves once done; never rejects
 */
export async function removeAssetDirectory(session: WorkspaceSession, assetId: string): Promise<void> {
  await session.storage.removeEmptyDirectory(assetDirectoryPath(assetId)).catch(() => undefined);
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
 * The number of assets in the trash.
 *
 * @param session the open workspace
 * @returns the count
 */
export function trashedAssetCount(session: WorkspaceSession): Promise<number> {
  return session.database.assets.countTrashed();
}

/**
 * The live assets whose name equals the typed one regardless of case, for the same-name hint.
 *
 * @param session the open workspace
 * @param name the typed name; surrounding white space is ignored
 * @returns at most `ASSET_NAME_MATCH_LIMIT` matches; none for an empty name
 */
export async function findAssetsByName(session: WorkspaceSession, name: string): Promise<AssetNameMatches> {
  const trimmed = name.trim();
  if (trimmed === '') return { matches: [] };
  return { matches: await session.database.assets.findByName(trimmed, ASSET_NAME_MATCH_LIMIT) };
}
