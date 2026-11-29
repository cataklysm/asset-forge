import { IMAGE_GENERATE_JOB, type FileRecord } from '@assetforge/contracts';
import { resolvePendingFileMove } from './file-move-recovery.js';
import { InvalidOperationError, NotFoundError } from './errors.js';
import { settleGenerationOfJob } from './generations.js';
import { commitMove, moveAndCommit } from './journaled-move.js';
import type { JobControl } from './job-types.js';
import { cancelJob } from './jobs.js';
import { stagingPath, TRASH_DIR, trashPath } from './paths.js';
import type { WorkspaceSession } from './session.js';
import { requireReachableStorage } from './storage-reachability.js';

// The steps the file trash and the asset purge share: the trash move, the purge and the job endings around them.

/** A purge failure report: the id of the file and its error. */
export type PurgeFailureReport = (fileId: string, error: Error) => void;

/** The refusal of a purge while a generation of the file runs. */
export const RUNNING_GENERATION_MESSAGE = 'This file still has a running generation';
/** The refusal of a restore or purge of a file that is not in the trash. */
export const NOT_IN_TRASH = 'The file is not in the trash';
/** The refusal of a trash or purge of a file whose import still runs. */
const STILL_IMPORTING = 'The file is still being imported';

/**
 * The file row.
 *
 * @param session the open workspace
 * @param fileId the file
 * @returns the file
 * @throws NotFoundError for an unknown file
 */
export async function requireFile(session: WorkspaceSession, fileId: string): Promise<FileRecord> {
  const file = await session.database.files.get(fileId);
  if (file === null) throw new NotFoundError(`File ${fileId} does not exist`);
  return file;
}

/**
 * The file after an open move row of it (left by an earlier failed commit, see `recoverFileMoves`) is resolved:
 * read again when there was one, else as it was.
 *
 * @param session the open workspace
 * @param file the file as read before
 * @returns the current file
 */
export async function afterPendingMove(session: WorkspaceSession, file: FileRecord): Promise<FileRecord> {
  const resolved = await resolvePendingFileMove(
    { storage: session.storage, files: session.database.files, fileMoves: session.database.fileMoves },
    file.id,
  );
  if (resolved === null) return file;
  return requireFile(session, file.id);
}

/**
 * Cancels the active jobs of a file being trashed; a running one is only asked to stop, not awaited. A running
 * generation is paid work and finishes (its result goes to the asset the file was in); a waiting one is cancelled
 * only while it is still pending, so one claimed meanwhile finishes too.
 *
 * @param session the open workspace
 * @param control the job control that stops running jobs
 * @param fileId the file being trashed
 * @returns resolves once every job is cancelled or asked to stop
 */
export async function cancelJobsOnTrash(session: WorkspaceSession, control: JobControl, fileId: string): Promise<void> {
  for (const job of await session.database.jobs.activeForFile(fileId)) {
    if (job.type !== IMAGE_GENERATE_JOB) await cancelJob(session, control, job.id);
    else if (job.status !== 'running') await cancelJob(session, control, job.id, { pendingOnly: true });
  }
}

/**
 * Ends the jobs of a file before its purge. Refused while a generation of the file runs. The check and the cancel
 * of every pending job (a generation settled `cancelled`) are one transaction, so no generation can start in
 * between; a running job of another type is then asked to stop.
 *
 * @param session the open workspace
 * @param control the job control that stops running jobs
 * @param fileId the file being purged
 * @returns resolves once every job is cancelled or asked to stop
 * @throws InvalidOperationError while a generation of the file runs
 */
async function cancelJobsOnPurge(session: WorkspaceSession, control: JobControl, fileId: string): Promise<void> {
  const { refused } = await session.database.jobs.cancelPendingOfFile({
    fileId,
    refuseRunning: [IMAGE_GENERATE_JOB],
    now: session.now().toISOString(),
    settled: (job) => settleGenerationOfJob(session, job, { status: 'cancelled' }),
  });
  if (refused) throw new InvalidOperationError(RUNNING_GENERATION_MESSAGE);
  for (const job of await session.database.jobs.activeForFile(fileId)) await cancelJob(session, control, job.id);
}

/**
 * Refuses a purge before anything is written while a generation of the file runs.
 *
 * @param session the open workspace
 * @param fileId the file to purge
 * @returns resolves when no generation of the file runs
 * @throws InvalidOperationError otherwise
 */
async function refuseRunningGeneration(session: WorkspaceSession, fileId: string): Promise<void> {
  const jobs = await session.database.jobs.activeForFile(fileId);
  if (jobs.some((job) => job.type === IMAGE_GENERATE_JOB && job.status === 'running')) {
    throw new InvalidOperationError(RUNNING_GENERATION_MESSAGE);
  }
}

/**
 * Refuses a file whose import still runs.
 *
 * @param file the file
 * @throws InvalidOperationError for a pending file
 */
export function refusePending(file: FileRecord): void {
  if (file.status === 'pending') throw new InvalidOperationError(STILL_IMPORTING);
}

/**
 * Moves a complete file into the trash by a journaled trash move, after its jobs are ended; a file whose binary is
 * missing is trashed without a move.
 *
 * @param session the open workspace
 * @param control the job control that stops running jobs of the file
 * @param file the complete file
 * @returns the trashed file
 */
export async function moveToTrash(
  session: WorkspaceSession,
  control: JobControl,
  file: FileRecord,
): Promise<FileRecord> {
  await cancelJobsOnTrash(session, control, file.id);
  const target = trashPath(file.id, file.originalName);
  await session.database.fileMoves.begin({
    fileId: file.id,
    kind: 'trash',
    targetRelativePath: target,
    targetAssetId: null,
    targetRole: null,
    createdAt: session.now().toISOString(),
  });
  if (!(await isBinaryPresent(session, file))) return commitMove(session, file.id);
  return moveAndCommit(session, file, target);
}

/**
 * Removes a failed import outright: its staging and inbox paths, then its row.
 *
 * @param session the open workspace
 * @param file the failed file
 * @returns resolves once the row is gone
 * @throws NotFoundError when the row was already gone
 */
export async function removeFailedImport(session: WorkspaceSession, file: FileRecord): Promise<void> {
  await session.storage.remove(stagingPath(file.id));
  await session.storage.remove(file.relativePath);
  const purged = await session.database.files.purge(file.id, session.now().toISOString());
  if (!purged) throw new NotFoundError(`File ${file.id} does not exist`);
}

/**
 * Whether the binary of a file being trashed is there; aborts the begun move row when the check fails.
 *
 * @param session the open workspace
 * @param file the file being trashed
 * @returns true when the binary exists, false when it is missing on a reachable storage
 * @throws the failure of the check, StorageUnreachableError among them
 */
async function isBinaryPresent(session: WorkspaceSession, file: FileRecord): Promise<boolean> {
  try {
    const exists = await session.storage.exists(file.relativePath);
    // A share that dropped after the first check also answers "missing": never trash as missing then.
    if (!exists) await requireReachableStorage(session.storage);
    return exists;
  } catch (error) {
    await session.database.fileMoves.abort(file.id).catch(() => undefined);
    throw error;
  }
}

/**
 * Deletes one trashed file for good: the row (with its tags, analysis, proposal and jobs) first, then the binary.
 *
 * @param session the open workspace
 * @param control the job control that stops running jobs of the file
 * @param fileId the file
 * @returns null once the file is purged
 * @throws InvalidOperationError for a file not in the trash or with a running generation
 */
export async function purgeFile(session: WorkspaceSession, control: JobControl, fileId: string): Promise<null> {
  const trashed = await requireFile(session, fileId);
  if (trashed.deletedAt === null) throw new InvalidOperationError(NOT_IN_TRASH);
  await requireReachableStorage(session.storage);
  await refuseRunningGeneration(session, trashed.id);
  const file = await afterPendingMove(session, trashed);
  // An earlier restore whose commit failed has just been completed: the file is live again.
  if (file.deletedAt === null) throw new InvalidOperationError(NOT_IN_TRASH);
  await cancelJobsOnPurge(session, control, file.id);
  const purged = await session.database.files.purge(file.id, session.now().toISOString());
  if (purged) await removePurgedBinary(session, file);
  else await refuseUnpurged(session, file.id);
  return null;
}

/**
 * Purges a file still attached to an asset being purged: the internal path of the asset purge, which the refusal
 * of single-file trash and purge for files of a trashed asset does not apply to. A failed import is removed
 * outright; a complete file is moved to the trash with the journaled trash move and then purged. A running
 * generation of the file refuses the purge before the move, so the file stays attached. A file that an open move
 * row hands to another asset is left alone there.
 *
 * @param session the open workspace
 * @param control the job control that stops running jobs of the file
 * @param assetId the asset being purged
 * @param fileId the attached file
 * @returns true once the file is gone; false when it no longer belongs to the asset and was left alone
 * @throws InvalidOperationError for a pending file or one with a running generation; StorageUnreachableError
 */
export async function purgeAttachedFile(
  session: WorkspaceSession,
  control: JobControl,
  assetId: string,
  fileId: string,
): Promise<boolean> {
  const attached = await requireFile(session, fileId);
  refusePending(attached);
  await requireReachableStorage(session.storage);
  if (attached.status === 'failed') {
    await removeFailedImport(session, attached);
    return true;
  }
  await refuseRunningGeneration(session, attached.id);
  const file = await afterPendingMove(session, attached);
  // The resolved move took the file to another asset or to the inbox: it is no longer part of this purge.
  if (file.deletedAt === null && file.assetId !== assetId) return false;
  if (file.deletedAt === null) await moveToTrash(session, control, file);
  await purgeFile(session, control, file.id);
  return true;
}

/**
 * Explains why the repository purged nothing: the row is gone (another purge won the race) or not in the trash.
 *
 * @param session the open workspace
 * @param fileId the file
 * @returns never resolves
 * @throws NotFoundError when the row is gone, else InvalidOperationError
 */
async function refuseUnpurged(session: WorkspaceSession, fileId: string): Promise<never> {
  await requireFile(session, fileId);
  throw new InvalidOperationError(NOT_IN_TRASH);
}

/**
 * Removes the binary of a purged file from the trash directory, then its tombstone; best effort. The tombstone
 * stays when the storage is no longer reachable afterwards, because a dropped share answers `remove` without an
 * error and without removing anything.
 *
 * @param session the open workspace
 * @param file the purged file as it was read
 * @returns resolves once done; never rejects
 */
async function removePurgedBinary(session: WorkspaceSession, file: FileRecord): Promise<void> {
  if (!file.relativePath.startsWith(`${TRASH_DIR}/`)) return;
  try {
    await session.storage.remove(file.relativePath);
    if (!(await session.storage.isReachable())) return;
    await session.database.files.forgetPurge(file.id);
  } catch {
    // The tombstone stays; the sweep on the next open removes the binary and then the tombstone.
  }
}
