import { resolve } from 'node:path';
import {
  NO_EXPORT_FOLDER_MESSAGE,
  TRAINING_SET_EXPORT_ACTIVE_MESSAGE,
  TRAINING_SET_EXPORT_JOB,
  TRAINING_SET_EXPORT_LANE,
  TrainingSetExportPayloadSchema,
  trainingSetExportDedupeKey,
  type StartTrainingSetExport,
  type TrainingSetExportPayload,
  type TrainingSetExportPreview,
} from '@assetforge/contracts';
import { InvalidOperationError, NotFoundError } from './errors.js';
import type { Job } from './job-types.js';
import type { ExportFolders } from './ports/export-folders.js';
import type { TrainingSetMemberState } from './ports/training-set-repository.js';
import type { WorkspaceSession } from './session.js';
import { TRAINING_SET_NOT_FOUND_MESSAGE } from './training-sets.js';
import { exportFolderBaseName, PARTIAL_SUFFIX, withCollisionSuffix } from './training-set-export-names.js';

// The preview and the start of a training set export.

/** The refusal of a job id that no export job has. */
const JOB_NOT_FOUND_MESSAGE = 'Job not found';
/** The statuses in which an export holds its folder name. */
const ACTIVE_EXPORT_STATUSES = ['queued', 'retry_wait', 'running'] as const;
/** What the export of a set has to write. */
type Snapshot = Pick<TrainingSetExportPayload, 'members' | 'withoutCaption'>;

/**
 * What an export would write now.
 *
 * @param session the open workspace
 * @param setId the training set
 * @returns the counts and sizes
 * @throws NotFoundError for an unknown set
 */
export async function previewTrainingSetExport(
  session: WorkspaceSession,
  setId: string,
): Promise<TrainingSetExportPreview> {
  await requireSetName(session, setId);
  const preview = { exportable: 0, withoutCaption: 0, unavailable: 0, bytes: 0, withoutCaptionBytes: 0 };
  for (const member of await session.database.trainingSets.memberStates(setId)) {
    if (!member.available) preview.unavailable += 1;
    else if (member.hasCaption) {
      preview.exportable += 1;
      preview.bytes += member.sizeBytes;
    } else {
      preview.withoutCaption += 1;
      preview.withoutCaptionBytes += member.sizeBytes;
    }
  }
  return preview;
}

/**
 * The name of a training set.
 *
 * @param session the open workspace
 * @param setId the training set
 * @returns the name
 * @throws NotFoundError for an unknown set
 */
async function requireSetName(session: WorkspaceSession, setId: string): Promise<string> {
  const set = await session.database.trainingSets.get(setId);
  if (set === null) throw new NotFoundError(TRAINING_SET_NOT_FOUND_MESSAGE);
  return set.name;
}

/**
 * Takes the snapshot: the available members in position order, numbered from 1 without gaps.
 *
 * @param members the member states in position order
 * @param missingCaption what to do with a member without a caption
 * @returns the numbered members and how many were left out for want of a caption
 */
function snapshotOf(members: readonly TrainingSetMemberState[], missingCaption: 'skip' | 'empty'): Snapshot {
  const taken: Snapshot['members'] = [];
  let withoutCaption = 0;
  for (const member of members) {
    if (!member.available) continue;
    if (missingCaption === 'skip' && !member.hasCaption) {
      withoutCaption += 1;
      continue;
    }
    taken.push({ fileId: member.fileId, number: taken.length + 1 });
  }
  return { members: taken, withoutCaption };
}

/**
 * The form in which two directories are the same: resolved, and compared regardless of case on Windows.
 *
 * @param directory the directory as typed
 * @returns the comparison form
 */
function directoryKey(directory: string): string {
  const resolved = resolve(directory);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

/**
 * The folder names that active exports hold in a directory.
 *
 * @param session the open workspace
 * @param directory the directory
 * @returns the names, in the folded form of names on the platform
 */
async function namesHeldByActiveExports(session: WorkspaceSession, directory: string): Promise<Set<string>> {
  const wanted = directoryKey(directory);
  const held = new Set<string>();
  for (const status of ACTIVE_EXPORT_STATUSES) {
    for (const job of await session.database.jobs.listByStatus(status)) {
      if (job.type !== TRAINING_SET_EXPORT_JOB) continue;
      const payload = TrainingSetExportPayloadSchema.safeParse(job.payload);
      if (payload.success && directoryKey(payload.data.directory) === wanted) held.add(payload.data.folderName);
    }
  }
  return held;
}

/**
 * The first folder name that neither the directory nor an active export has, also not as `.partial`.
 *
 * @param session the open workspace
 * @param folders the file system side of the export
 * @param request the directory and the set name
 * @returns the folder name
 */
async function freeFolderName(
  session: WorkspaceSession,
  folders: ExportFolders,
  request: { directory: string; setName: string },
): Promise<string> {
  const base = exportFolderBaseName(request.setName, session.now());
  const held = await namesHeldByActiveExports(session, request.directory);
  for (let attempt = 1; ; attempt += 1) {
    const name = withCollisionSuffix(base, attempt);
    if (held.has(name)) continue;
    if (await folders.exists(request.directory, name)) continue;
    if (await folders.exists(request.directory, `${name}${PARTIAL_SUFFIX}`)) continue;
    return name;
  }
}

/**
 * Takes the snapshot of a set, picks a free folder name and queues the export job.
 *
 * @param session the open workspace
 * @param folders the file system side of the export
 * @param request the set, the directory and what to do with members without a caption
 * @returns the id of the queued job
 * @throws ValidationFailedError for a directory that breaks the rule, InvalidOperationError when the set is already
 *   being exported
 */
export async function startTrainingSetExport(
  session: WorkspaceSession,
  folders: ExportFolders,
  request: StartTrainingSetExport,
): Promise<{ jobId: string }> {
  const setName = await requireSetName(session, request.setId);
  await folders.checkDirectory(request.directory);
  const snapshot = snapshotOf(await session.database.trainingSets.memberStates(request.setId), request.missingCaption);
  const folderName = await freeFolderName(session, folders, { directory: request.directory, setName });
  const payload: TrainingSetExportPayload = {
    v: 1,
    setId: request.setId,
    setName,
    directory: request.directory,
    folderName,
    missingCaption: request.missingCaption,
    ...snapshot,
  };
  const jobId = session.newId();
  const queued = await session.database.jobs.enqueue({
    jobs: [
      {
        id: jobId,
        type: TRAINING_SET_EXPORT_JOB,
        resourceClass: 'io',
        fileId: null,
        lane: TRAINING_SET_EXPORT_LANE,
        payload,
        dedupeKey: trainingSetExportDedupeKey(request.setId),
      },
    ],
    now: session.now().toISOString(),
  });
  if (queued.length === 0) throw new InvalidOperationError(TRAINING_SET_EXPORT_ACTIVE_MESSAGE);
  return { jobId };
}

/**
 * Whether a job is a succeeded training set export.
 *
 * @param job the job
 * @returns the payload of a succeeded export; null for any other job
 */
function succeededExportPayload(job: Job): TrainingSetExportPayload | null {
  if (job.type !== TRAINING_SET_EXPORT_JOB || job.status !== 'succeeded') return null;
  const payload = TrainingSetExportPayloadSchema.safeParse(job.payload);
  return payload.success ? payload.data : null;
}

/**
 * The folder a succeeded export wrote.
 *
 * @param session the open workspace
 * @param jobId the export job
 * @returns the directory and the folder name from the job payload
 * @throws NotFoundError for an unknown job, InvalidOperationError when the job is not a succeeded export
 */
export async function exportFolderOf(
  session: WorkspaceSession,
  jobId: string,
): Promise<{ directory: string; folderName: string }> {
  const job = await session.database.jobs.get(jobId);
  if (job === null) throw new NotFoundError(JOB_NOT_FOUND_MESSAGE);
  const payload = succeededExportPayload(job);
  if (payload === null) throw new InvalidOperationError(NO_EXPORT_FOLDER_MESSAGE);
  return { directory: payload.directory, folderName: payload.folderName };
}
