import type { AssetMergeResult } from '@assetforge/contracts';
import { relocateFile } from './asset-files.js';
import { removeAssetDirectory } from './asset-trash.js';
import { InvalidOperationError } from './errors.js';
import { requireAsset } from './require-asset.js';
import type { WorkspaceSession } from './session.js';

/** The refusal of a merge of an asset into itself. */
const SELF_MERGE = 'An asset cannot be merged into itself';

/**
 * Merges one live asset into another. Every file of the source moves into the target with its role, one journaled
 * move after the other; when one could not be moved the merge stops there and nothing else changes, so running it
 * again continues. Otherwise one transaction moves what the source owns into the target and deletes the source,
 * and the source's empty directory is removed, best effort.
 *
 * @param session the open workspace
 * @param request the source that goes away and the target that stays
 * @returns whether the source is gone, how many files moved and how many could not
 * @throws InvalidOperationError for the same asset twice or an asset in the trash; NotFoundError for an unknown one
 */
export async function mergeAssets(
  session: WorkspaceSession,
  request: { sourceId: string; targetId: string },
): Promise<AssetMergeResult> {
  const { sourceId, targetId } = request;
  if (sourceId === targetId) throw new InvalidOperationError(SELF_MERGE);
  await requireAsset(session, sourceId);
  await requireAsset(session, targetId);

  const result: AssetMergeResult = { merged: false, moved: 0, failed: 0 };
  for (const fileId of await session.database.files.listIdsOfAsset(sourceId)) {
    if (await moveIntoTarget(session, fileId, targetId)) result.moved++;
    else result.failed++;
  }
  if (result.failed > 0) return result;

  const outcome = await session.database.assets.merge({ sourceId, targetId, now: session.now().toISOString() });
  // A file or a move row that arrived meanwhile keeps the source; running the merge again continues.
  if (outcome !== 'merged') return result;
  await removeAssetDirectory(session, sourceId);
  return { ...result, merged: true };
}

/**
 * Moves one file of the source into the target with its role.
 *
 * @param session the open workspace
 * @param fileId the file of the source
 * @param targetId the target asset
 * @returns true when the file now belongs to the target; false for any failure, an incomplete file among them
 */
async function moveIntoTarget(session: WorkspaceSession, fileId: string, targetId: string): Promise<boolean> {
  const file = await session.database.files.get(fileId);
  if (file === null || file.role === null) return false;
  try {
    await relocateFile(session, fileId, { assetId: targetId, role: file.role });
    return true;
  } catch {
    return false;
  }
}
