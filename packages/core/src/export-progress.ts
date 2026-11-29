import type { TrainingSetExportProgress } from '@assetforge/contracts';

// The in-memory progress of the running training set export.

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

/** The state of the run being tracked. */
interface TrackedRun {
  jobId: string;
  setId: string;
  done: number;
  total: number;
  cancelling: boolean;
}

/**
 * Creates a tracker.
 *
 * @returns an empty tracker
 */
export function createExportProgressTracker(): ExportProgressTracker {
  let state: TrackedRun | null = null;
  return {
    begin(run) {
      state = { ...run, done: 0, cancelling: false };
    },
    step(jobId) {
      if (state !== null && state.jobId === jobId) state.done += 1;
    },
    markCancelling(jobId) {
      if (state !== null && state.jobId === jobId) state.cancelling = true;
    },
    end(jobId) {
      if (state !== null && state.jobId === jobId) state = null;
    },
    current() {
      return state === null ? null : { ...state };
    },
  };
}
