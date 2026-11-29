import { useState, type UIEvent } from 'react';
import { PAGE_SIZE } from '../paged-list';
import { failedFirstEntry } from '../paged-view';
import { usePagedList, type PagedList } from './usePagedList';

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
 * A list of trashed records loaded page by page while its table is scrolled.
 *
 * @param key the list key; a new key reads the list again
 * @param fetchPage reads one page
 * @returns the records, the total, a failure and the scroll handler
 */
export function useTrashedTable<T extends { id: string }>(
  key: string,
  fetchPage: (offset: number, limit: number) => Promise<{ items: T[]; total: number }>,
): TrashedTable<T> {
  const [pages, setPages] = useState(1);
  const list = usePagedList<T>(key, fetchPage, firstPages(pages));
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
  return { list, items, total, failed: failedFirstEntry(list.state), onScroll };
}
