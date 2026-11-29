import { useEffect, useState } from 'react';
import type { TrainingSetExportProgress } from '@assetforge/contracts';
import { call } from './api';
import { startPolling } from './poller';

// The progress of the running training set export, polled while the view of a set is shown.

/** How often the progress is asked for while the view is shown. */
export const TRAINING_SET_EXPORT_POLL_MS = 500;

/**
 * While `active`, asks `trainingSets:exportProgress` every `TRAINING_SET_EXPORT_POLL_MS`, one request at a time. A
 * failed request keeps the last value and the next tick asks again; inactive resets the progress to null.
 *
 * @param setId the set the view shows; a new set starts without a value
 * @param active whether the view is shown
 * @returns the running export's progress, or null when none runs
 */
export function useTrainingSetExport(setId: string, active: boolean): TrainingSetExportProgress {
  const [progress, setProgress] = useState<TrainingSetExportProgress>(null);
  useEffect(() => {
    setProgress(null);
    if (!active) return;
    return startPolling(() => call('trainingSets:exportProgress', {}), setProgress, TRAINING_SET_EXPORT_POLL_MS);
  }, [setId, active]);
  return progress;
}
