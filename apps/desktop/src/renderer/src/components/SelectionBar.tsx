import type { ReactNode } from 'react';
import { CheckCheck, X } from 'lucide-react';
import { BUTTON, FOCUS } from '../ui';

// The bar above a list while something is selected.

interface Props {
  /** The number of selected items. */
  count: number;
  /** Clears the selection. */
  onClear(): void;
  /** The actions for the selection. */
  children: ReactNode;
  /** Selects the entire matching list, including unloaded pages. */
  onSelectAll?(): void;
  /** Whether selection controls wait for an operation. */
  disabled?: boolean;
  /** Whether all pages are being read for selection. */
  selecting?: boolean;
}

/**
 * "n selected", the selection's actions and "Clear selection"; nothing without a selection.
 *
 * @param props the count, the clear action and the selection's actions
 * @returns the bar, or nothing
 */
export function SelectionBar({ count, onClear, children, onSelectAll, disabled = false, selecting = false }: Props) {
  if (count < 1 && onSelectAll === undefined) return null;
  return (
    <div
      className={`mb-3 flex min-h-12 shrink-0 flex-wrap items-center gap-2 rounded-control border px-3 py-2 ${count > 0 ? 'border-accent/25 bg-accent-soft/60' : 'border-line bg-surface'}`}
    >
      {count > 0 && <span className="mr-2 text-sm font-medium tabular-nums text-text">{count} selected</span>}
      {onSelectAll !== undefined && (
        <button type="button" className={BUTTON} disabled={disabled || selecting} onClick={onSelectAll}>
          <CheckCheck size={15} aria-hidden />
          {selecting ? 'Selecting…' : 'Select all'}
        </button>
      )}
      {count > 0 && children}
      {count > 0 && (
        <button
          type="button"
          className={`ml-auto inline-flex h-8 items-center gap-1.5 rounded-control px-2 text-sm text-muted hover:text-text disabled:opacity-50 ${FOCUS}`}
          disabled={disabled || selecting}
          onClick={onClear}
        >
          <X size={14} aria-hidden />
          Clear selection
        </button>
      )}
    </div>
  );
}
