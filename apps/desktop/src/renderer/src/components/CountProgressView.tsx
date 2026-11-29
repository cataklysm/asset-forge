import { IMPORT_CANCEL_LABEL, IMPORT_CANCEL_TITLE, IMPORT_PROGRESS_LABEL, importCountText } from '../labels';
import { BUTTON, MUTED } from '../ui';

// A count of finished items, a progress bar and Cancel: the look of a running import, merge or purge.

/** The props of the count view. */
interface Props {
  /** The number of finished items. */
  done: number;
  /** The number of items in all. */
  total: number;
  /** Whether a cancel is already under way; Cancel is disabled then. */
  cancelling: boolean;
  /** Asks the operation to stop after the current item. */
  onCancel(): void;
  /** The share of the bar that is filled, between 0 and 1; `done` over `total` by default. */
  value?: number;
  /** The accessible name of the bar. */
  label?: string;
  /** The tooltip of Cancel. */
  cancelTitle?: string;
}

/**
 * '<done> of <total>', a bar and Cancel.
 *
 * @param props the counts, the cancel state and the optional bar share and texts
 * @returns the view
 */
export function CountProgressView({
  done,
  total,
  cancelling,
  onCancel,
  value,
  label = IMPORT_PROGRESS_LABEL,
  cancelTitle = IMPORT_CANCEL_TITLE,
}: Props) {
  const share = value ?? (total <= 0 ? 0 : Math.min(1, Math.max(0, done / total)));
  const percent = share * 100;
  const text = importCountText(done, total);
  return (
    <div className="flex items-center gap-2">
      <span className={`text-sm tabular-nums ${MUTED}`}>{text}</span>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(percent)}
        aria-valuetext={text}
        className="h-2 w-32 overflow-hidden rounded-full border border-line bg-surface"
      >
        <div className="h-full bg-accent" style={{ width: `${percent}%` }} />
      </div>
      <button type="button" className={BUTTON} title={cancelTitle} disabled={cancelling} onClick={onCancel}>
        {IMPORT_CANCEL_LABEL}
      </button>
    </div>
  );
}
