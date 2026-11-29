import type { TrainingSetExportProgress } from '@assetforge/contracts';

// The in-memory progress of the running training set export. Filled in by the core lane.

/** The progress of the running export, kept in memory. */
export interface ExportProgressTracker {
  /**
   * Starts tracking a run.
   *
   * @param run the job, the set and how many members the run writes
   */
  begin(run: { jobId: string; setId: string; total: number }): void;
  /**
   * One member is done.
   *
   * @param jobId the job
   */
  step(jobId: string): void;
  /**
   * Marks the run as cancelling.
   *
   * @param jobId the job
   */
  markCancelling(jobId: string): void;
  /**
   * Stops tracking the run.
   *
   * @param jobId the job
   */
  end(jobId: string): void;
  /**
   * The progress of the running export.
   *
   * @returns the progress; null when nothing runs
   */
  current(): TrainingSetExportProgress;
}

/**
 * Creates a tracker.
 *
 * @returns an empty tracker
 */
export function createExportProgressTracker(): ExportProgressTracker {
  throw new Error('not implemented');
}
