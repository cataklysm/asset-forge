import type { FileRecord, FileRole } from '@assetforge/contracts';
import { purgeTrashedAsset } from './asset-purge.js';
import { InvalidOperationError, NotFoundError } from './errors.js';
import { eachFile, type FileBatchItem } from './file-batch.js';
import {
  afterPendingMove,
  moveToTrash,
  NOT_IN_TRASH,
  type PurgeFailureReport,
  purgeFile,
  refusePending,
  removeFailedImport,
  requireFile,
} from './file-trash-steps.js';
import type { JobControl } from './job-types.js';
import { moveAndCommit } from './journaled-move.js';
import { assetFilePath, inboxPath } from './paths.js';
import { purgeTrashedProjects } from './project-trash.js';
import { TRASHED_ASSET_MESSAGE } from './require-asset.js';
import type { WorkspaceSession } from './session.js';
import { requireReachableStorage } from './storage-reachability.js';

export { purgeAttachedFile, RUNNING_GENERATION_MESSAGE } from './file-trash-steps.js';

/** Where a restored file goes: its relative path, and its asset and role (both null in the inbox). */
interface RestorePlacement {
  relativePath: string;
  assetId: string | null;
  role: FileRole | null;
}

/** How many files `emptyTrash` purges in one batch. */
const EMPTY_CHUNK = 200;
/** The refusal of an action on a file in the trash. */
export const TRASHED_FILE_MESSAGE = 'The file is in the trash';

/**
 * Refuses a file in the trash, or one of an asset in the trash: it can be restored or purged, but not placed,
 * tagged, opened or analysed.
 *
 * @param file the file to check
 * @throws InvalidOperationError for a file in the trash (`TRASHED_FILE_MESSAGE`) or of a trashed asset
 *   (`TRASHED_ASSET_MESSAGE`)
 */
export function requireLiveFile(file: FileRecord): void {
  if (file.deletedAt !== null) throw new InvalidOperationError(TRASHED_FILE_MESSAGE);
  if (file.assetTrashed) throw new InvalidOperationError(TRASHED_ASSET_MESSAGE);
}

/**
 * Moves files into the trash. A complete file keeps its tags, analysis and proposal; its origin is
 * recorded so a restore can return it. A failed import has nothing worth keeping and is removed
 * outright. A file whose binary is missing is still trashed, without a move.
 *
 * @param session the open workspace
 * @param control the job control that stops running jobs of the files
 * @param fileIds the files, in request order
 * @returns one item per file: the trashed file, null for a removed failed import, or the error
 */
export function trashFiles(
  session: WorkspaceSession,
  control: JobControl,
  fileIds: readonly string[],
): Promise<FileBatchItem[]> {
  return eachFile(fileIds, (fileId) => trashFile(session, control, fileId));
}

/**
 * Moves one file into the trash, or removes it when its import failed.
 *
 * @param session the open workspace
 * @param control the job control that stops running jobs of the file
 * @param fileId the file
 * @returns the trashed file; null for a removed failed import
 */
async function trashFile(session: WorkspaceSession, control: JobControl, fileId: string): Promise<FileRecord | null> {
  const file = await requireFile(session, fileId);
  refusePending(file);
  if (file.deletedAt !== null) throw new InvalidOperationError('The file is already in the trash');
  if (file.assetTrashed) throw new InvalidOperationError(TRASHED_ASSET_MESSAGE);
  await requireReachableStorage(session.storage);

  if (file.status === 'failed') {
    await removeFailedImport(session, file);
    return null;
  }
  return moveToTrash(session, control, file);
}

/**
 * Returns trashed files to their asset and role, or to the inbox when that asset is gone.
 *
 * @param session the open workspace
 * @param fileIds the files, in request order
 * @returns one item per file: the restored file or the error
 */
export function restoreFiles(session: WorkspaceSession, fileIds: readonly string[]): Promise<FileBatchItem[]> {
  return eachFile(fileIds, (fileId) => restoreFile(session, fileId));
}

/**
 * Returns one trashed file.
 *
 * @param session the open workspace
 * @param fileId the file
 * @returns the restored file
 */
async function restoreFile(session: WorkspaceSession, fileId: string): Promise<FileRecord> {
  const trashed = await requireFile(session, fileId);
  if (trashed.deletedAt === null) throw new InvalidOperationError(NOT_IN_TRASH);
  await requireReachableStorage(session.storage);
  const file = await afterPendingMove(session, trashed);
  // An earlier restore whose commit failed has just been completed.
  if (file.deletedAt === null) return file;
  await requireBinaryToRestore(session, file);

  const placement = await restorePlacementOf(session, file);
  await session.database.fileMoves.begin({
    fileId: file.id,
    kind: 'restore',
    targetRelativePath: placement.relativePath,
    targetAssetId: placement.assetId,
    targetRole: placement.role,
    createdAt: session.now().toISOString(),
  });
  return moveAndCommit(session, file, placement.relativePath);
}

/**
 * Refuses a restore whose binary is missing.
 *
 * @param session the open workspace
 * @param file the trashed file
 * @returns resolves when the binary exists
 * @throws StorageUnreachableError when the storage dropped meanwhile, else InvalidOperationError
 */
async function requireBinaryToRestore(session: WorkspaceSession, file: FileRecord): Promise<void> {
  if (await session.storage.exists(file.relativePath)) return;
  // A storage that dropped after the first check answers the storage error, not "missing".
  await requireReachableStorage(session.storage);
  throw new InvalidOperationError('The file is missing on disk and cannot be restored');
}

/**
 * Where a restored file goes: back to its asset and role while that asset exists and is not in the trash, else to
 * the inbox.
 *
 * @param session the open workspace
 * @param file the trashed file
 * @returns the relative path, asset and role of the restored file
 */
async function restorePlacementOf(session: WorkspaceSession, file: FileRecord): Promise<RestorePlacement> {
  const asset = file.trashedAssetId === null ? null : await session.database.assets.get(file.trashedAssetId);
  const isBackToAsset = asset !== null && asset.deletedAt === null && file.trashedRole !== null;
  const assetId = isBackToAsset ? file.trashedAssetId : null;
  const role = isBackToAsset ? file.trashedRole : null;
  const relativePath =
    assetId !== null && role !== null
      ? assetFilePath(assetId, role, file.id, file.originalName)
      : inboxPath(file.id, file.originalName);
  return { relativePath, assetId, role };
}

/**
 * Deletes trashed files for good: the row (with its tags, analysis, proposal and jobs) first, then
 * the binary. A binary that cannot be removed now is left for `sweepTrash`; the file counts as purged. A file
 * with a running generation is refused (`This file still has a running generation`) before anything is written.
 *
 * @param session the open workspace
 * @param control the job control that stops running jobs of the files
 * @param fileIds the files, in request order
 * @returns one item per file: null for a purged file, or the error
 */
export function purgeFiles(
  session: WorkspaceSession,
  control: JobControl,
  fileIds: readonly string[],
): Promise<FileBatchItem[]> {
  return eachFile(fileIds, (fileId) => purgeFile(session, control, fileId));
}

/**
 * Purges every file in the trash in chunks, then every asset in the trash with its files, then every project in
 * the trash. A file whose row is already gone when its turn comes (another purge won the race) counts as neither
 * purged nor failed: it left the trash as asked. Files, assets and projects count alike.
 *
 * @param session the open workspace
 * @param control the job control that stops running jobs of the files
 * @param onFailure called once per file that could not be purged, with its error, so the host can log the code
 * @returns how many files, assets and projects were purged and how many failed
 */
export async function emptyTrash(
  session: WorkspaceSession,
  control: JobControl,
  onFailure?: PurgeFailureReport,
): Promise<{ purged: number; failed: number }> {
  const ids = await session.database.files.listTrashedIds();
  const result = { purged: 0, failed: 0 };
  for (let i = 0; i < ids.length; i += EMPTY_CHUNK) {
    for (const item of await purgeFiles(session, control, ids.slice(i, i + EMPTY_CHUNK))) {
      countPurgeItem(result, item, onFailure);
    }
  }
  for (const assetId of await session.database.assets.listTrashedIds()) {
    const purge = await purgeTrashedAsset(session, control, assetId, onFailure);
    result.purged += purge.purgedFiles + (purge.purged ? 1 : 0);
    result.failed += purge.failed + (purge.purged ? 0 : 1);
  }
  const projects = await purgeTrashedProjects(session);
  result.purged += projects.purged;
  result.failed += projects.failed;
  return result;
}

/**
 * Counts one purge result of `emptyTrash`.
 *
 * @param result the counts so far, updated in place
 * @param item the result of one purge
 * @param onFailure called for an item that failed
 */
function countPurgeItem(
  result: { purged: number; failed: number },
  item: FileBatchItem,
  onFailure: PurgeFailureReport | undefined,
): void {
  if (item.error === null) {
    result.purged++;
    return;
  }
  if (item.error instanceof NotFoundError) return;
  result.failed++;
  try {
    onFailure?.(item.fileId, item.error);
  } catch {
    // A failing report never changes the outcome of the purge.
  }
}

/**
 * The number of files in the trash.
 *
 * @param session the open workspace
 * @returns the count
 */
export function trashCount(session: WorkspaceSession): Promise<number> {
  return session.database.files.countTrashed();
}
