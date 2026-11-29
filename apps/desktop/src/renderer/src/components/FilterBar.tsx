import { Children, type ReactNode } from 'react';
import { CLEAR_FILTERS_LABEL } from '../labels';
import { BUTTON } from '../ui';
import { Spinner } from './Spinner';

/** The props of `FilterBar`. */
interface Props {
  /** One child per toolbar row; the count and "Clear filters" end the last row. */
  children: ReactNode;
  /** The result count text; null hides it. */
  resultCount: string | null;
  /** Clears the filters; null hides "Clear filters". */
  onClear: (() => void) | null;
  /** The tooltip of the count. */
  countTitle?: string;
  /** The list is loading in the background; a spinner then shows before the count. Absent reserves no space. */
  busy?: boolean;
}

/**
 * Filter rows of a list screen: 40 high, 12 apart, the result count right-aligned.
 *
 * @param props the rows, the count, its tooltip, the clear callback and the loading state
 * @returns the filter rows
 */
export function FilterBar({ children, resultCount, onClear, countTitle, busy }: Props) {
  const rows = Children.toArray(children);
  const trailing = (
    <div className="ml-auto flex items-center gap-3">
      {busy !== undefined && <Spinner busy={busy} />}
      {resultCount !== null && (
        <span className="text-sm tabular-nums text-muted" title={countTitle} aria-live="polite">
          {resultCount}
        </span>
      )}
      {onClear !== null && (
        <button type="button" className={BUTTON} onClick={onClear}>
          {CLEAR_FILTERS_LABEL}
        </button>
      )}
    </div>
  );
  return (
    <div className="flex flex-col gap-3">
      {(rows.length === 0 ? [null] : rows).map((row, index, all) => (
        <div key={index} className="flex min-h-10 flex-wrap items-center gap-3">
          {row}
          {index === all.length - 1 && trailing}
        </div>
      ))}
    </div>
  );
}
