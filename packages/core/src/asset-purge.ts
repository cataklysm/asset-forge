import { NotFoundError } from './errors.js';
import { purgeAttachedFile, type PurgeFailureReport } from './file-trash-steps.js';
import type { JobControl } from './job-types.js';
import { assetDirectoryPath } from './paths.js';
import type { WorkspaceSession } from './session.js';

// The purge of one asset in the trash, shared by `purgeAsset` and `emptyTrash`; not part of the core's public
// surface.

/** How often the file loop runs before the purge gives up and the asset stays: once, and once more. */
const PURGE_PASSES = 2;

/** What one asset purge did: whether the asset is gone, and how many of its files were purged or failed. */
export interface AssetPurgeCount {
  purged: boolean;
  purgedFiles: number;
  failed: number;
}

/**
 * The purge of an asset in the trash as `emptyTrash` counts it. Never rejects: an asset that is gone or no longer
 * in the trash counts as not purged, a failure of the final write too. A file whose trash move succeeded but whose
 * purge failed stays detached in the file trash and no longer holds the asset, so running the purge again deletes
 * the asset. When a running job placed a file into the asset meanwhile, the file loop runs once more before the
 * asset stays.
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
  for (let pass = 0; pass < PURGE_PASSES; pass++) {
    for (const fileId of await session.database.files.listIdsOfAsset(assetId)) {
      await purgeOneFile(session, control, { assetId, fileId }, count, onFailure);
    }
    if (count.failed > 0) return count;
    const outcome = await session.database.assets.purge(assetId).catch(() => null);
    if (outcome === 'purged') {
      count.purged = true;
      await removeAssetDirectory(session, assetId);
      return count;
    }
    // A file placed by a running job meanwhile gets one more pass; anything else keeps the asset.
    if (outcome !== 'has_files') return count;
  }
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
