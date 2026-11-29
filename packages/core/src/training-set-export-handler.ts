import { TrainingSetExportPayloadSchema, type TrainingSetExportPayload } from '@assetforge/contracts';
import { describeError } from './error-description.js';
import type { ExportProgressTracker } from './export-progress.js';
import { JobError, type Job, type JobEffects, type JobHandler } from './job-types.js';
import { errorLogLine, writeLine } from './log-line.js';
import type { ExportFolders, ExportFolderTarget, TrainingImageSource } from './ports/export-folders.js';
import type { WorkspaceSession } from './session.js';
import { targetJobError, writeMember, type MemberWriter } from './training-set-export-member.js';
import { exportTargetOf, startExport } from './training-set-export-recovery.js';

// The job handler of `training_set.export`: writes the snapshot of a set into `<folder>.partial` and renames it
// when every member is done. The run is safe to repeat: a member is rewritten from the start, never half kept.

/** What the export handler works with. */
export interface TrainingSetExportHandlerDependencies {
  /** The open workspace. */
  session: WorkspaceSession;
  /** The file system side of the export. */
  folders: ExportFolders;
  /** The renditions of originals the export cannot stream. */
  images: TrainingImageSource;
  /** The progress of the running export. */
  progress: ExportProgressTracker;
  /** Reports what the export changed; the export changes no file, so this stays unused for now. */
  effects?: JobEffects;
}

/** A name a crashed write leaves behind: a member file that never got its final name. */
const OWN_TEMPORARY_NAME = /^\d{4,}\.(png|jpg|webp|txt)\.tmp$/;

/** The counts a run collects. */
interface RunCounts {
  exported: number;
  skippedUnavailable: number;
  skippedNoCaption: number;
}

/**
 * Creates the handler of `training_set.export` jobs.
 *
 * @param dependencies the workspace, the folders, the image source and the progress tracker
 * @returns the handler
 */
export function createTrainingSetExportHandler(dependencies: TrainingSetExportHandlerDependencies): JobHandler {
  return {
    resourceClass: 'io',
    onInterrupted: 'requeue',
    run(job, signal) {
      return runExport(dependencies, job, signal);
    },
  };
}

/**
 * One export run. An unexpected failure of a port is logged and ends as `internal_error`.
 *
 * @param dependencies the workspace, the folders, the image source and the progress tracker
 * @param job the job
 * @param signal aborts the run
 * @returns resolves once the folder is finished and the result stored
 * @throws `JobError` for every failure, or the signal's reason when it aborted
 */
async function runExport(
  dependencies: TrainingSetExportHandlerDependencies,
  job: Job,
  signal: AbortSignal,
): Promise<void> {
  const parsed = TrainingSetExportPayloadSchema.safeParse(job.payload);
  if (!parsed.success) throw new JobError('internal_error');
  try {
    await exportSnapshot(dependencies, job, parsed.data, signal);
  } catch (cause) {
    if (cause instanceof JobError || signal.aborted) throw cause;
    writeLine(
      dependencies.session.log,
      errorLogLine('Training set export failed unexpectedly', { job: job.id }, describeError(cause)),
    );
    throw new JobError('internal_error', { cause });
  }
}

/**
 * The run for a parsed payload: start, members, final step.
 *
 * @param dependencies the workspace, the folders, the image source and the progress tracker
 * @param job the job
 * @param payload the snapshot
 * @param signal aborts the run
 */
async function exportSnapshot(
  dependencies: TrainingSetExportHandlerDependencies,
  job: Job,
  payload: TrainingSetExportPayload,
  signal: AbortSignal,
): Promise<void> {
  const { session, folders, progress } = dependencies;
  try {
    await folders.checkDirectory(payload.directory);
  } catch (cause) {
    throw new JobError('export_location_unreachable', { cause });
  }
  const start = await startExport(folders, payload, () => snapshotBytes(session, payload));
  if (start.kind === 'recovered') {
    await session.database.jobs.setExportResult(job.id, { result: start.result, now: session.now().toISOString() });
    return;
  }
  progress.begin({ jobId: job.id, setId: payload.setId, total: payload.members.length });
  const onAbort = () => progress.markCancelling(job.id);
  signal.addEventListener('abort', onAbort, { once: true });
  try {
    if (signal.aborted) onAbort();
    const counts = await writeMembers(dependencies, job, payload, signal);
    await finishFolder(dependencies, job, payload, counts);
  } finally {
    signal.removeEventListener('abort', onAbort);
    progress.end(job.id);
  }
}

/**
 * Renames the folder; a failing target is a job error.
 *
 * @param folders the export folders
 * @param target the export folder
 * @returns false when the final folder exists
 * @throws `JobError('export_no_space')` or `JobError('export_location_unreachable')` when the target fails
 */
async function finishTarget(folders: ExportFolders, target: ExportFolderTarget): Promise<boolean> {
  try {
    return await folders.finish(target);
  } catch (cause) {
    throw targetJobError(cause);
  }
}

/**
 * The stored size of every member of the snapshot.
 *
 * @param session the open workspace
 * @param payload the snapshot
 * @returns the sum in bytes; a member that is gone counts 0
 */
async function snapshotBytes(session: WorkspaceSession, payload: TrainingSetExportPayload): Promise<number> {
  let total = 0;
  for (const member of payload.members) {
    total += (await session.database.files.get(member.fileId))?.sizeBytes ?? 0;
  }
  return total;
}

/**
 * Writes every member in number order.
 *
 * @param dependencies the workspace, the folders, the image source and the progress tracker
 * @param job the job
 * @param payload the snapshot
 * @param signal aborts the run
 * @returns the counts of the run
 */
async function writeMembers(
  dependencies: TrainingSetExportHandlerDependencies,
  job: Job,
  payload: TrainingSetExportPayload,
  signal: AbortSignal,
): Promise<RunCounts> {
  const writer: MemberWriter = {
    session: dependencies.session,
    folders: dependencies.folders,
    images: dependencies.images,
    target: exportTargetOf(payload),
    missingCaption: payload.missingCaption,
    memberCount: payload.members.length,
    signal,
  };
  const counts: RunCounts = { exported: 0, skippedUnavailable: 0, skippedNoCaption: payload.withoutCaption };
  for (const member of payload.members) {
    signal.throwIfAborted();
    const outcome = await writeMember(writer, member);
    if (outcome === 'written') counts.exported += 1;
    else if (outcome === 'unavailable') counts.skippedUnavailable += 1;
    else counts.skippedNoCaption += 1;
    dependencies.progress.step(job.id);
  }
  return counts;
}

/**
 * Removes the leftovers of crashed writes, renames the folder and stores the result.
 *
 * @param dependencies the workspace and the folders
 * @param job the job
 * @param payload the snapshot
 * @param counts the counts of the run
 * @throws `JobError('export_location_unreachable')` when the final folder appeared meanwhile
 */
async function finishFolder(
  dependencies: TrainingSetExportHandlerDependencies,
  job: Job,
  payload: TrainingSetExportPayload,
  counts: RunCounts,
): Promise<void> {
  const { session, folders } = dependencies;
  const target: ExportFolderTarget = exportTargetOf(payload);
  const leftovers = (await folders.listPartial(target)).filter((name) => OWN_TEMPORARY_NAME.test(name));
  if (leftovers.length > 0) await folders.removeFromPartial(target, leftovers);
  if (!(await finishTarget(folders, target))) throw new JobError('export_location_unreachable');
  await session.database.jobs.setExportResult(job.id, {
    result: { ...counts, folderName: payload.folderName },
    now: session.now().toISOString(),
  });
}
