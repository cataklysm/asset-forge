import { useEffect, useState } from 'react';
import type { DuplicateDetail, DuplicatePage, DuplicateQuery, DuplicateStatus } from '@assetforge/contracts';
import { call, describeError } from '../api';

/** Status polling never overlaps requests and stops publishing when the page unmounts. */
class DuplicatePoller {
  private alive = true;
  private timer: ReturnType<typeof setTimeout> | undefined;
  constructor(
    private readonly publish: (status: DuplicateStatus) => void,
    private readonly report: (message: string) => void,
  ) {}
  start(): void {
    void this.poll();
  }
  stop(): void {
    this.alive = false;
    clearTimeout(this.timer);
  }
  private async poll(): Promise<void> {
    try {
      const status = await call('duplicates:status', {});
      if (this.alive) this.publish(status);
    } catch (cause) {
      if (this.alive) this.report(describeError(cause));
    }
    if (this.alive) this.timer = setTimeout(() => void this.poll(), 2000);
  }
}

/** Bounded catalog pages, with stale-response guards and polling only while mounted. */
export function useDuplicates(query: DuplicateQuery, groupId: string | null, detailOffset: number, token: number) {
  const [status, setStatus] = useState<DuplicateStatus | null>(null);
  const [groups, setGroups] = useState<DuplicatePage>({ items: [], total: 0 });
  const [detail, setDetail] = useState<DuplicateDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const key = JSON.stringify(query);
  useEffect(() => {
    const poller = new DuplicatePoller(setStatus, setError);
    poller.start();
    return () => poller.stop();
  }, [token]);
  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    void call('duplicates:list', query)
      .then(
        (result) => {
          if (alive) setGroups(result);
        },
        (cause) => {
          if (alive) setError(describeError(cause));
        },
      )
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [key, status?.revision, token]);
  useEffect(() => {
    let alive = true;
    setDetail(null);
    if (groupId)
      void call('duplicates:group', { ...query, id: groupId, offset: detailOffset, limit: 50 }).then(
        (result) => {
          if (alive) setDetail(result);
        },
        (cause) => {
          if (alive) setError(describeError(cause));
        },
      );
    return () => {
      alive = false;
    };
  }, [key, groupId, detailOffset, status?.revision, token]);
  return { status, groups, detail, error, loading };
}
