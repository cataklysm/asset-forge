import type { AssetMergeResult } from '@assetforge/contracts';
import { relocateFile } from './asset-files.js';
import { removeAssetDirectory } from './asset-purge.js';
import { InvalidOperationError } from './errors.js';
import { requireAsset } from './require-asset.js';
import type { WorkspaceSession } from './session.js';

/** The refusal of a merge of an asset into itself. */
const SELF_MERGE = 'An asset cannot be merged into itself';

/** A merge failure report: the id of the file that could not be moved and its error. */
export type MergeFailureReport = (fileId: string, error: Error) => void;

/**
 * Merges one live asset into another. Every file of the source moves into the target with its role, one journaled
 * move after the other. A file that cannot be moved stays in the source and the remaining files are still tried;
 * when any file failed, nothing else changes and the source stays, so running the merge again continues. Otherwise
 * one transaction moves what the source owns into the target and deletes the source, and the source's empty
 * directory is removed, best effort.
 *
 * @param session the open workspace
 * @param request the source that goes away and the target that stays
 * @param onFailure called once per file that could not be moved, with its error, so the host can log the code
 * @returns whether the source is gone, how many files moved and how many could not
 * @throws InvalidOperationError for the same asset twice or an asset in the trash; NotFoundError for an unknown one
 */
export async function mergeAssets(
  session: WorkspaceSession,
  request: { sourceId: string; targetId: string },
  onFailure?: MergeFailureReport,
): Promise<AssetMergeResult> {
  const { sourceId, targetId } = request;
  if (sourceId === targetId) throw new InvalidOperationError(SELF_MERGE);
  await requireAsset(session, sourceId);
  await requireAsset(session, targetId);

  const result: AssetMergeResult = { merged: false, moved: 0, failed: 0 };
  for (const fileId of await session.database.files.listIdsOfAsset(sourceId)) {
    if (await moveIntoTarget(session, { fileId, targetId }, onFailure)) result.moved++;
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
 * @param move the file of the source and the target asset
 * @param onFailure called when the file could not be moved
 * @returns true when the file now belongs to the target; false for any failure, an incomplete file among them
 */
async function moveIntoTarget(
  session: WorkspaceSession,
  move: { fileId: string; targetId: string },
  onFailure: MergeFailureReport | undefined,
): Promise<boolean> {
  try {
    const file = await session.database.files.get(move.fileId);
    if (file === null) throw new InvalidOperationError(`File ${move.fileId} does not exist`);
    if (file.role === null) throw new InvalidOperationError(`File ${move.fileId} has no role`);
    await relocateFile(session, move.fileId, { assetId: move.targetId, role: file.role });
    return true;
  } catch (error) {
    reportFailure(onFailure, move.fileId, error);
    return false;
  }
}

/**
 * Hands one failure to the report; a failing report never changes the outcome of the merge.
 *
 * @param onFailure the report, if any
 * @param fileId the file that could not be moved
 * @param error why
 */
function reportFailure(onFailure: MergeFailureReport | undefined, fileId: string, error: unknown): void {
  try {
    onFailure?.(fileId, error instanceof Error ? error : new Error(String(error)));
  } catch {
    // A broken report is ignored.
  }
}
