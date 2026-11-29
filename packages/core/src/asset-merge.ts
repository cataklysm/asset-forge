import type { AssetMergeResult } from '@assetforge/contracts';
import { relocateFile } from './asset-files.js';
import type { AssetOperationHooks } from './asset-operation.js';
import { removeAssetDirectory } from './asset-purge.js';
import { InvalidOperationError } from './errors.js';
import { requireAsset } from './require-asset.js';
import type { WorkspaceSession } from './session.js';

/** The refusal of a merge of an asset into itself. */
const SELF_MERGE = 'An asset cannot be merged into itself';

/** How often the file loop runs before the merge gives up and the source stays: once, and once more. */
const MERGE_PASSES = 2;

/** A merge failure report: the id of the file that could not be moved and its error. */
export type MergeFailureReport = (fileId: string, error: Error) => void;

/**
 * Merges one live asset into another. Every file of the source moves into the target with its role, one journaled
 * move after the other. A file that cannot be moved stays in the source and the remaining files are still tried;
 * when any file failed, nothing else changes and the source stays, so running the merge again continues. Otherwise
 * one transaction moves what the source owns into the target and deletes the source, and the source's empty
 * directory is removed, best effort. When a running job placed a file into the source meanwhile, the file loop
 * runs once more before the source stays. With hooks, the total grows by the files of every pass, every file counts
 * as done once handled, and a cancel asked before a file stops the merge there: files already moved stay in the
 * target, the transaction is not run and the source stays.
 *
 * @param session the open workspace
 * @param request the source that goes away and the target that stays
 * @param onFailure called once per file that could not be moved, with its error, so the host can log the code
 * @param hooks progress and cancel of a running merge, if tracked
 * @returns whether the source is gone, how many files moved and how many could not, and whether a cancel stopped it
 * @throws InvalidOperationError for the same asset twice or an asset in the trash; NotFoundError for an unknown one
 */
export async function mergeAssets(
  session: WorkspaceSession,
  request: { sourceId: string; targetId: string },
  onFailure?: MergeFailureReport,
  hooks?: AssetOperationHooks,
): Promise<AssetMergeResult> {
  const { sourceId, targetId } = request;
  if (sourceId === targetId) throw new InvalidOperationError(SELF_MERGE);
  await requireAsset(session, sourceId);
  await requireAsset(session, targetId);

  const result: AssetMergeResult = { merged: false, moved: 0, failed: 0, cancelled: false };
  for (let pass = 0; pass < MERGE_PASSES; pass++) {
    await moveFilesOfSource(session, request, result, { onFailure, hooks });
    if (result.cancelled || result.failed > 0) return result;
    const outcome = await session.database.assets.merge({ sourceId, targetId, now: session.now().toISOString() });
    if (outcome === 'merged') {
      await removeAssetDirectory(session, sourceId);
      return { ...result, merged: true };
    }
    // A file placed by a running job meanwhile gets one more pass; anything else keeps the source.
    if (outcome !== 'has_files') return result;
  }
  return result;
}

/**
 * Moves every file the source holds now into the target and counts the outcome.
 *
 * @param session the open workspace
 * @param request the source and the target
 * @param result the counts so far, updated in place
 * @param reporting the failure report and the progress hooks
 * @returns resolves once every file was tried or a cancel stopped the loop; never rejects for a single file
 */
async function moveFilesOfSource(
  session: WorkspaceSession,
  request: { sourceId: string; targetId: string },
  result: AssetMergeResult,
  reporting: { onFailure: MergeFailureReport | undefined; hooks: AssetOperationHooks | undefined },
): Promise<void> {
  const { onFailure, hooks } = reporting;
  const fileIds = await session.database.files.listIdsOfAsset(request.sourceId);
  hooks?.onTotal(fileIds.length);
  for (const fileId of fileIds) {
    if (hooks?.isCancelled()) {
      result.cancelled = true;
      return;
    }
    if (await moveIntoTarget(session, { fileId, targetId: request.targetId }, onFailure)) result.moved++;
    else result.failed++;
    hooks?.onFileDone();
  }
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
