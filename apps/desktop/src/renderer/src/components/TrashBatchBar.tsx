import { RotateCcw, Trash2 } from 'lucide-react';
import { BUTTON, BUTTON_DANGER } from '../ui';
import { CountProgressView } from './CountProgressView';
import { SelectionBar } from './SelectionBar';

/** Selection actions and progress that stay visible above a scrolling trash table. */
export function TrashBatchBar({
  count,
  noun,
  busy,
  selecting,
  progress,
  onSelectAll,
  onClear,
  onRestore,
  onPurge,
  onCancel,
}: {
  count: number;
  noun: 'assets' | 'projects';
  busy: boolean;
  selecting: boolean;
  progress: { done: number; total: number; cancelling: boolean } | null;
  onSelectAll(): void;
  onClear(): void;
  onRestore(): void;
  onPurge(): void;
  onCancel(): void;
}) {
  return (
    <div role="group" aria-label={`Selected ${noun}`} className="shrink-0">
      {progress === null ? (
        <SelectionBar count={count} onClear={onClear} onSelectAll={onSelectAll} disabled={busy} selecting={selecting}>
          <button type="button" className={BUTTON} disabled={busy} onClick={onRestore}>
            <RotateCcw size={15} aria-hidden />
            Restore
          </button>
          <button type="button" className={BUTTON_DANGER} disabled={busy} onClick={onPurge}>
            <Trash2 size={15} aria-hidden />
            Delete permanently
          </button>
        </SelectionBar>
      ) : (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-control border border-accent/25 bg-accent-soft/60 px-4 py-3">
          <p className="text-sm font-medium">
            Processing {progress.total} {noun}
          </p>
          <CountProgressView
            {...progress}
            onCancel={onCancel}
            label="Selection progress"
            cancelTitle="Stops after the current item; completed changes are kept"
          />
        </div>
      )}
    </div>
  );
}
