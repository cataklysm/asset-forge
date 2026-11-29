import { pagesForRows } from './gallery';
import type { PagedList } from './hooks/usePagedList';
import type { VisibleRows } from './hooks/useVirtualRows';
import type { PagedState } from './paged-list';

/** The visible rows a table reported, with the key of the list it showed. */
export type ShownRows = VisibleRows & { viewKey: string };

/**
 * The pages a virtualised list wants: page 0 until the total is known, then the pages of the visible
 * rows of the displayed list (none while another list is about to mount).
 *
 * @param total the total; null while unknown
 * @param rows the visible rows; null before the first report
 * @param viewKey the key of the displayed list
 * @returns the page numbers
 */
export function wantedPages(total: number | null, rows: ShownRows | null, viewKey: string): number[] {
  if (total === null) return [0];
  if (rows === null || rows.viewKey !== viewKey) return [];
  return pagesForRows(rows.firstRow, rows.lastRow, rows.columns, total);
}

/**
 * The failed page that takes the place of the whole list while the total is unknown, with its failure text.
 *
 * @param state the paged list
 * @returns the first failed page with its failure text (null without one), or null
 */
export function failedFirstEntry<T>(state: PagedState<T>): { page: number; message: string | null } | null {
  if (state.total !== null) return null;
  for (const [page, entry] of state.pages) {
    if (entry.status === 'failed') return { page, message: entry.message ?? null };
  }
  return null;
}

/**
 * Whether a list loads: other filters while the old results stay, a refresh in place, or the first page behind the
 * skeleton until it failed. The spinner beside the count shows exactly then.
 *
 * @param list the paged list
 * @returns true while a spinner belongs beside the list
 */
export function isListBusy<T>(list: Pick<PagedList<T>, 'state' | 'pending' | 'refreshing'>): boolean {
  return list.pending || list.refreshing || (list.state.total === null && failedFirstEntry(list.state) === null);
}

/**
 * The `data-index` of the item that holds the focus inside an element.
 *
 * @param root the element to look in; null finds nothing
 * @returns the index, or null when the focus is not on an item inside `root`
 */
export function focusedIndex(root: HTMLElement | null): number | null {
  const active = document.activeElement;
  if (root === null || !(active instanceof Element) || !root.contains(active)) return null;
  const value = active.closest('[data-index]')?.getAttribute('data-index');
  const index = value === undefined || value === null ? NaN : Number(value);
  return Number.isInteger(index) && index >= 0 ? index : null;
}
