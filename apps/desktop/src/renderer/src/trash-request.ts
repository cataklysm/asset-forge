import { TRASHED_PROJECT_MESSAGE } from '@assetforge/contracts';
import { ApiError, describeError } from './api';

// The request runner shared by the lists and views of the trash.

/** Where `runTrashRequest` reports to. */
export interface TrashRequestReport {
  /** Marks the buttons busy while the request runs. */
  setBusy(busy: boolean): void;
  /** Shows the message of a failure, or clears it with null. */
  setError(message: string | null): void;
  /** Runs after the request, whatever the outcome; `succeeded` tells which one it was. */
  finish(succeeded: boolean): void;
}

/**
 * Runs one request with the busy flag and the error line; `finish` runs after it, whatever the outcome.
 *
 * @param action the request
 * @param report where the state goes
 * @returns true when the request succeeded
 */
export async function runTrashRequest(action: () => Promise<unknown>, report: TrashRequestReport): Promise<boolean> {
  report.setBusy(true);
  report.setError(null);
  let succeeded = false;
  try {
    await action();
    succeeded = true;
  } catch (caught) {
    report.setError(describeError(caught));
  } finally {
    report.setBusy(false);
    report.finish(succeeded);
  }
  return succeeded;
}

/**
 * Whether a failure says that the thing asked for is gone: unknown, or a project that is in the trash. Any other
 * refusal is a real error and stays visible.
 *
 * @param error the failure of a request
 * @returns true for `not_found` and for `invalid_operation` with the trashed-project message
 */
export function isGoneError(error: unknown): boolean {
  if (!(error instanceof ApiError)) return false;
  return (
    error.code === 'not_found' || (error.code === 'invalid_operation' && error.message === TRASHED_PROJECT_MESSAGE)
  );
}
