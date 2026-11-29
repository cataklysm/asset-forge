import type { StartTrainingSetExport, TrainingSetExportPreview } from '@assetforge/contracts';
import type { ExportFolders } from './ports/export-folders.js';
import type { WorkspaceSession } from './session.js';

// The preview and the start of a training set export. Filled in by the core lane.

/**
 * What an export would write now.
 *
 * @param session the open workspace
 * @param setId the training set
 * @returns the counts and sizes
 * @throws NotFoundError for an unknown set
 */
export function previewTrainingSetExport(session: WorkspaceSession, setId: string): Promise<TrainingSetExportPreview> {
  void session;
  void setId;
  throw new Error('not implemented');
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
export function startTrainingSetExport(
  session: WorkspaceSession,
  folders: ExportFolders,
  request: StartTrainingSetExport,
): Promise<{ jobId: string }> {
  void session;
  void folders;
  void request;
  throw new Error('not implemented');
}

/**
 * The folder a succeeded export wrote.
 *
 * @param session the open workspace
 * @param jobId the export job
 * @returns the directory and the folder name from the job payload
 * @throws NotFoundError for an unknown job, InvalidOperationError when the job is not a succeeded export
 */
export function exportFolderOf(
  session: WorkspaceSession,
  jobId: string,
): Promise<{ directory: string; folderName: string }> {
  void session;
  void jobId;
  throw new Error('not implemented');
}
