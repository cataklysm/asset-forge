import { useState, type UIEvent } from 'react';
import { PAGE_SIZE } from '../paged-list';
import { failedFirstEntry, isListBusy } from '../paged-view';
import { usePagedList, type PagedList } from './usePagedList';
import { useReloadInPlace } from './useReloadInPlace';

// The paging shared by the tables of trashed assets and trashed projects.

/** The distance from the bottom of the table in pixels at which the next page is asked for. */
const NEAR_BOTTOM_PX = 200;

/** What a table of trashed records needs. */
export interface TrashedTable<T> {
  /** The paged list, for refresh and retry. */
  list: PagedList<T>;
  /** The loaded records of the wanted pages. */
  items: T[];
  /** The total once known. */
  total: number | null;
  /** The first failed page, or null. */
  failed: ReturnType<typeof failedFirstEntry>;
  /** Whether a page is being read, at first or again in the background. */
  busy: boolean;
  /** Asks for the next page when the table is scrolled close to its end. */
  onScroll(event: UIEvent<HTMLDivElement>): void;
}

/**
 * The page numbers to keep loaded for a number of wanted pages.
 *
 * @param pages how many pages from the start are wanted
 * @returns the page numbers
 */
function firstPages(pages: number): number[] {
  return Array.from({ length: pages }, (_, index) => index);
}

/**
 * A list of trashed records loaded page by page while its table is scrolled. A changed reload token reads
 * the loaded pages again in place, so the shown rows stay until the new answers arrive.
 *
 * @param key the list key
 * @param reloadToken changes when the list has to be read again from outside
 * @param fetchPage reads one page
 * @returns the records, the total, a failure, the loading state and the scroll handler
 */
export function useTrashedTable<T extends { id: string }>(
  key: string,
  reloadToken: number,
  fetchPage: (offset: number, limit: number) => Promise<{ items: T[]; total: number }>,
): TrashedTable<T> {
  const [pages, setPages] = useState(1);
  const list = usePagedList<T>(key, fetchPage, firstPages(pages));
  useReloadInPlace(reloadToken, list.refresh);
  const total = list.state.total;
  const items = firstPages(pages).flatMap((page) => {
    const entry = list.state.pages.get(page);
    return entry?.status === 'loaded' ? entry.items : [];
  });
  const onScroll = (event: UIEvent<HTMLDivElement>) => {
    const element = event.currentTarget;
    const nearBottom = element.scrollHeight - element.scrollTop - element.clientHeight < NEAR_BOTTOM_PX;
    if (nearBottom && total !== null && pages * PAGE_SIZE < total) setPages((count) => count + 1);
  };
  return { list, items, total, failed: failedFirstEntry(list.state), busy: isListBusy(list), onScroll };
}
