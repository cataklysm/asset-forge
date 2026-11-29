import type { ImportProgress } from '@assetforge/contracts';
import { importProgressValue, type ImportProgressState } from '../import-progress';
import { IMPORTING_TEXT } from '../labels';
import { MUTED } from '../ui';
import { CountProgressView } from './CountProgressView';

// The progress of a running import in place of the import button.

/**
 * What a screen shows of its import: the progress once known, the plain busy text while the import call runs
 * without one, and nothing while the file picker or the ZIP choice is still open.
 *
 * @param props the screen's import progress state
 * @returns the status, or nothing
 */
export function ImportStatus({ state }: { state: ImportProgressState }) {
  if (state.progress !== null) return <ImportProgressView progress={state.progress} onCancel={state.cancel} />;
  if (!state.isRunning) return null;
  return <span className={`text-sm ${MUTED}`}>{IMPORTING_TEXT}</span>;
}

/** The props of the progress view. */
interface Props {
  /** The progress of the running import. */
  progress: ImportProgress;
  /** Asks the import to stop after the current item. */
  onCancel(): void;
}

/**
 * A running import: '<done> of <total>', a bar that also moves within one file, and Cancel.
 *
 * @param props the progress and the cancel
 * @returns the view
 */
export function ImportProgressView({ progress, onCancel }: Props) {
  return (
    <CountProgressView
      done={progress.done}
      total={progress.total}
      cancelling={progress.cancelling}
      onCancel={onCancel}
      value={importProgressValue(progress)}
    />
  );
}
