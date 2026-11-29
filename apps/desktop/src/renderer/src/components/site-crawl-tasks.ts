import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SiteCrawlTask, SiteCrawlTaskSummary } from '@assetforge/contracts';
import { call, messageOf } from '../api';
import { startPolling } from '../poller';
import { CRAWL_POLL_MS } from './site-import-state';

/** Task rows requested at a time; results themselves are loaded only for the selected task. */
export const CRAWL_TASK_PAGE_SIZE = 20;

/** Persisted task list of the open workspace. Closing the view stops polling, never the underlying work. */
export interface CrawlTaskList {
  items: SiteCrawlTaskSummary[];
  total: number;
  page: number;
  loading: boolean;
  error: string | null;
  setPage(page: number): void;
  refresh(): Promise<void>;
}

/**
 * Loads and polls a page of saved extractions independently of any dialog-owned crawl promise.
 *
 * @returns the page, total and controls
 */
export function useCrawlTasks(): CrawlTaskList {
  const [page, setPage] = useState(0);
  const [items, setItems] = useState<SiteCrawlTaskSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const epoch = useRef(0);
  const refresh = useRef<() => Promise<void>>(() => Promise.resolve());

  useEffect(() => {
    const id = ++epoch.current;
    let pending: Promise<void> | null = null;
    setLoading(true);
    const read = () => {
      if (pending !== null) return pending;
      pending = call('sites:listCrawls', { limit: CRAWL_TASK_PAGE_SIZE, offset: page * CRAWL_TASK_PAGE_SIZE })
        .then(
          (answer) => {
            if (id !== epoch.current) return;
            setItems(answer.items);
            setTotal(answer.total);
            setError(null);
          },
          (caught: unknown) => {
            if (id === epoch.current) setError(messageOf(caught));
          },
        )
        .finally(() => {
          pending = null;
          if (id === epoch.current) setLoading(false);
        });
      return pending;
    };
    refresh.current = read;
    void read();
    const stop = startPolling(read, () => {}, CRAWL_POLL_MS);
    return () => {
      epoch.current = id + 1;
      stop();
    };
  }, [page]);

  const reload = useCallback(() => refresh.current(), []);
  return { items, total, page, loading, error, setPage, refresh: reload };
}

/**
 * Reads a selected task only when its persisted revision changes or the owner refreshes it.
 *
 * @param crawlId the selected task
 * @param summary lightweight current state; download counters do not invalidate review contents
 * @param refreshToken an explicit refresh counter
 * @param deferImportedReview wait for an explicit file-review request when showing import outcomes
 * @returns its full review data and any read failure
 */
export function useCrawlTask(
  crawlId: string | null,
  summary: SiteCrawlTaskSummary | undefined,
  refreshToken: number,
  deferImportedReview = false,
) {
  const [task, setTask] = useState<SiteCrawlTask | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [requestedReview, setRequestedReview] = useState<string | null>(null);
  const [reviewToken, setReviewToken] = useState(0);
  const deferred = deferImportedReview && isImported(summary?.status) && requestedReview !== crawlId;
  const revision = reviewRevision(summary);
  useEffect(() => {
    setRequestedReview(null);
  }, [crawlId]);
  useEffect(() => {
    let current = true;
    setError(null);
    setLoading(crawlId !== null && !deferred);
    if (crawlId !== null && !deferred) {
      call('sites:getCrawl', { crawlId }).then(
        (answer) => {
          if (current) {
            setTask(answer);
            setLoading(false);
          }
        },
        (caught: unknown) => {
          if (current) {
            setError(messageOf(caught));
            setLoading(false);
          }
        },
      );
    }
    return () => {
      current = false;
    };
  }, [crawlId, revision, refreshToken, deferred, reviewToken]);
  const presented = useMemo(() => {
    const loaded = task?.crawlId === crawlId ? task : null;
    if (summary === undefined) return loaded;
    if (loaded !== null && loaded.updatedAt > summary.updatedAt) return loaded;
    return { ...(loaded ?? { result: null, candidates: [] }), ...summary };
  }, [task, crawlId, summary]);
  const requestReview = useCallback(() => {
    setRequestedReview(crawlId);
    setReviewToken((current) => current + 1);
    setLoading(true);
  }, [crawlId]);
  return { task: presented, error, loading, requestReview };
}

/** @param status task phase @returns whether only import status is needed until files are explicitly reviewed */
function isImported(status: SiteCrawlTaskSummary['status'] | undefined): boolean {
  return status !== undefined && ['imported', 'completed', 'import_failed', 'already_imported'].includes(status);
}

/**
 * Completed discovery contents stay unchanged while their downloads move through the queue.
 * @param summary polled header
 * @returns a small content revision independent of download progress and outcome transitions
 */
function reviewRevision(summary: SiteCrawlTaskSummary | undefined): string | undefined {
  if (summary === undefined) return undefined;
  return JSON.stringify([
    summary.updatedAt,
    isImported(summary.status) ? 'imported' : summary.status,
    summary.progress,
  ]);
}
