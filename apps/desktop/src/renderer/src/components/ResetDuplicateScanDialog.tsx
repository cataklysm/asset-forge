import { useRef, useState } from 'react';
import { describeError } from '../api';
import { ALERT } from '../ui';
import { ConfirmDialog } from './ConfirmDialog';

/** The confirmation's state while a single reset request runs. */
interface ResetState {
  running: { current: boolean };
  setBusy(busy: boolean): void;
  setError(error: string | null): void;
}

/**
 * Runs a reset once; a failure keeps the dialog and the user's choice available for retry.
 *
 * @param clearDismissed the explicitly chosen review reset
 * @param onReset the reset request and success callback
 * @param state the dialog's request guard and feedback
 */
async function confirmReset(
  clearDismissed: boolean,
  onReset: (clearDismissed: boolean) => Promise<void>,
  state: ResetState,
): Promise<void> {
  if (state.running.current) return;
  state.running.current = true;
  state.setBusy(true);
  state.setError(null);
  try {
    await onReset(clearDismissed);
  } catch (cause) {
    state.setError(describeError(cause));
  } finally {
    state.running.current = false;
    state.setBusy(false);
  }
}

/**
 * Explains a workspace-wide rescan and offers an independent, opt-in reset of dismissed matches.
 *
 * @param props the request and the close callback
 * @returns the reset confirmation
 */
export function ResetDuplicateScanDialog({
  onReset,
  onClose,
}: {
  onReset(clearDismissed: boolean): Promise<void>;
  onClose(): void;
}) {
  const [clearDismissed, setClearDismissed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const running = useRef(false);
  return (
    <ConfirmDialog
      open
      title="Reset duplicate scan?"
      description="Rebuild the image index and duplicate matches for the entire workspace. Indexing restarts in the background and may take a while for large libraries. Your files stay unchanged."
      confirmLabel="Reset and rescan"
      destructive={false}
      busy={busy}
      onConfirm={() => void confirmReset(clearDismissed, onReset, { running, setBusy, setError })}
      onCancel={onClose}
    >
      <label className="flex items-start gap-3 text-sm">
        <input
          type="checkbox"
          aria-label="Also restore dismissed matches"
          className="mt-1 accent-accent"
          checked={clearDismissed}
          disabled={busy}
          onChange={(event) => setClearDismissed(event.target.checked)}
        />
        <span>
          <span className="block text-text">Also restore dismissed matches</span>
          <span className="mt-1 block text-muted">Pairs marked as “Not a duplicate” will appear for review again.</span>
        </span>
      </label>
      {error !== null && (
        <p role="alert" className={`mt-4 ${ALERT}`}>
          {error}
        </p>
      )}
    </ConfirmDialog>
  );
}
