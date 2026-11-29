import { Pause, Play, RefreshCw, RotateCcw, ScanSearch } from 'lucide-react';
import type { DuplicateStatus } from '@assetforge/contracts';
import { BUTTON, BUTTON_INLINE } from '../ui';

/** Consistent, explicitly paginated controls for the master list and comparison. */
export function DuplicatePager({
  offset,
  total,
  size,
  onChange,
}: {
  offset: number;
  total: number;
  size: number;
  onChange(offset: number): void;
}) {
  return (
    <div className="flex shrink-0 items-center justify-between gap-3 border-t border-line p-2 text-xs text-muted">
      <button
        type="button"
        className={BUTTON_INLINE}
        disabled={offset === 0}
        onClick={() => onChange(Math.max(0, offset - size))}
      >
        Previous
      </button>
      <span>{total ? `${offset + 1}–${Math.min(offset + size, total)} of ${total}` : '0 results'}</span>
      <button
        type="button"
        className={BUTTON_INLINE}
        disabled={offset + size >= total}
        onClick={() => onChange(offset + size)}
      >
        Next
      </button>
    </div>
  );
}

/** Persistent index state and controls; completed indexing stays compact so results get the space. */
export function DuplicateIndexStatus({
  status,
  busy,
  onToggle,
  onRetry,
  onReset,
}: {
  status: DuplicateStatus | null;
  busy: boolean;
  onToggle(): void;
  onRetry(): void;
  onReset(): void;
}) {
  const processed = (status?.indexed ?? 0) + (status?.unavailable ?? 0);
  const label = !status
    ? 'Loading index…'
    : status.paused
      ? 'Image indexing paused'
      : status.pending
        ? 'Indexing images in the background'
        : 'Image index up to date';
  return (
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-4 rounded-lg border border-line bg-surface px-4 py-3">
      <div className="flex min-w-56 flex-1 items-center gap-3">
        <span className="rounded-lg bg-raised p-2 text-accent">
          <ScanSearch size={20} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm">{label}</p>
          {status && (
            <p className="mt-1 text-xs text-muted">
              {status.indexed.toLocaleString()} indexed &middot; {status.pending.toLocaleString()} pending &middot;{' '}
              {status.unavailable.toLocaleString()} unavailable
            </p>
          )}
          <div
            role="progressbar"
            aria-label="Image indexing progress"
            aria-valuenow={processed}
            aria-valuemin={0}
            aria-valuemax={Math.max(1, status?.total ?? 1)}
            className={status?.pending ? 'mt-2 h-1 overflow-hidden rounded bg-raised' : 'sr-only'}
          >
            <div
              className="h-full bg-accent"
              style={{ width: Math.min(100, (100 * processed) / Math.max(1, status?.total ?? 1)) + '%' }}
            />
          </div>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={BUTTON}
          disabled={!status || busy}
          title="Rebuild the duplicate scan for the entire workspace"
          onClick={onReset}
        >
          <RotateCcw size={15} aria-hidden />
          Reset scan
        </button>
        {!!status?.unavailable && (
          <button
            type="button"
            className={BUTTON}
            disabled={busy}
            title="Retry unreadable or unsupported images"
            onClick={onRetry}
          >
            <RefreshCw size={15} />
            Retry unavailable
          </button>
        )}
        <button type="button" className={BUTTON} disabled={!status || busy} onClick={onToggle}>
          {status?.paused ? <Play size={15} /> : <Pause size={15} />}{' '}
          {status?.paused ? 'Resume indexing' : 'Pause indexing'}
        </button>
      </div>
    </div>
  );
}
