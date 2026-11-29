import { TRAINING_SET_EXPORT_JOB } from '@assetforge/contracts';
import {
  createTrainingSetExportHandler,
  type ExportFolders,
  type ExportProgressTracker,
  type JobEffects,
  type JobHandler,
  type TrainingImageSource,
  type WorkspaceSession,
} from '@assetforge/core';

/** What the training set export job runs with. */
export interface ExportJobDependencies {
  /** The file system side of the export. */
  folders: ExportFolders;
  /** The renditions of originals the export cannot stream. */
  images: TrainingImageSource;
  /** The progress of the running export. */
  progress: ExportProgressTracker;
}

/**
 * The handler registration of the training set export for one open workspace.
 *
 * @param dependencies what the export runs with
 * @param session the open workspace
 * @param effects the change feed the export reports to
 * @returns the handler by its job type
 */
export function exportHandlerFor(
  dependencies: ExportJobDependencies,
  session: WorkspaceSession,
  effects: JobEffects,
): Record<string, JobHandler> {
  return {
    [TRAINING_SET_EXPORT_JOB]: createTrainingSetExportHandler({ session, ...dependencies, effects }),
  };
}
