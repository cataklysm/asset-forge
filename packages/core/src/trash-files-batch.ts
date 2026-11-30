import type { FileRecord } from '@assetforge/contracts';
import { InvalidOperationError } from './errors.js';
import { eachFile, type FileBatchItem } from './file-batch.js';
import { prepareTrashMove, refusePending, removeFailedImport, requireFile } from './file-trash-steps.js';
import { commitMove } from './journaled-move.js';
import type { JobControl } from './job-types.js';
import { TRASHED_ASSET_MESSAGE } from './require-asset.js';
import type { WorkspaceSession } from './session.js';
import { requireReachableStorage } from './storage-reachability.js';

/** Maximum prepared moves before one transaction commits their metadata and search index. */
const TRASH_BATCH_SIZE = 50;

/**
 * Trashes files in bounded, recoverable groups. Every binary has a journal before moving; metadata and the index
 * commit together. Duplicated ids flush the group first to preserve sequential request semantics.
 * @param session open workspace
 * @param control job cancellation
 * @param fileIds requested files, including duplicates
 * @returns per-file outcomes in request order; one failure does not stop the remaining files
 */
export async function trashFiles(
  session: WorkspaceSession,
  control: JobControl,
  fileIds: readonly string[],
): Promise<FileBatchItem[]> {
  const result: FileBatchItem[] = [];
  let pending: FileBatchItem[] = [];
  for (const fileId of fileIds) {
    if (pending.length === TRASH_BATCH_SIZE || pending.some((item) => item.fileId === fileId)) {
      await finishBatch(session, pending);
      pending = [];
    }
    const item: FileBatchItem = { fileId, file: null, error: null };
    result.push(item);
    try {
      if (await prepareFile(session, control, fileId)) pending.push(item);
    } catch (error) {
      item.error = error instanceof Error ? error : new Error('Unexpected error', { cause: error });
    }
  }
  await finishBatch(session, pending);
  return result;
}

/**
 * @param session open workspace
 * @param control job cancellation
 * @param fileId requested file
 * @returns true for a prepared complete file, false for a removed failed import
 */
async function prepareFile(session: WorkspaceSession, control: JobControl, fileId: string): Promise<boolean> {
  const file = await requireFile(session, fileId);
  refusePending(file);
  if (file.deletedAt !== null) throw new InvalidOperationError('The file is already in the trash');
  if (file.assetTrashed) throw new InvalidOperationError(TRASHED_ASSET_MESSAGE);
  await requireReachableStorage(session.storage);
  if (file.status === 'failed') {
    await removeFailedImport(session, file);
    return false;
  }
  await prepareTrashMove(session, control, file);
  return true;
}

/**
 * A failed atomic batch changes no metadata. Individual journal recovery then preserves existing partial outcomes.
 * @param session open workspace
 * @param pending prepared items, updated in place
 * @returns after every prepared move was committed or reported as failed
 */
async function finishBatch(session: WorkspaceSession, pending: FileBatchItem[]): Promise<void> {
  if (pending.length === 0) return;
  let outcomes: FileBatchItem[];
  const ids = pending.map((item) => item.fileId);
  if (pending.length === 1) {
    outcomes = await eachFile(ids, (id) => commitMove(session, id));
    Object.assign(pending[0]!, outcomes[0]!);
    return;
  }
  try {
    const files = await session.database.fileMoves.commitMany(ids);
    outcomes = files.map((file: FileRecord) => ({ fileId: file.id, file, error: null }));
  } catch {
    outcomes = await eachFile(ids, (id) => commitMove(session, id));
  }
  for (let i = 0; i < pending.length; i++) Object.assign(pending[i]!, outcomes[i]!);
}
