import type { ExportProgressTracker } from './export-progress.js';
import type { JobEffects, JobHandler } from './job-types.js';
import type { ExportFolders, TrainingImageSource } from './ports/export-folders.js';
import type { WorkspaceSession } from './session.js';

// The job handler of `training_set.export`. Filled in by the core lane.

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

/**
 * Creates the handler of `training_set.export` jobs.
 *
 * @param dependencies the workspace, the folders, the image source and the progress tracker
 * @returns the handler
 */
export function createTrainingSetExportHandler(dependencies: TrainingSetExportHandlerDependencies): JobHandler {
  void dependencies;
  throw new Error('not implemented');
}
