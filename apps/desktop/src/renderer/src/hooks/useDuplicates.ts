import { useEffect, useState } from 'react';
import type { DuplicateDetail, DuplicatePage, DuplicateQuery, DuplicateStatus } from '@assetforge/contracts';
import { call, describeError } from '../api';

/** Bounded catalog pages, with stale-response guards and polling only while mounted. */
export function useDuplicates(query: DuplicateQuery, groupId: string | null, detailOffset: number, token: number) {
  const [status, setStatus] = useState<DuplicateStatus | null>(null);
  const [groups, setGroups] = useState<DuplicatePage>({ items: [], total: 0 });
  const [detail, setDetail] = useState<DuplicateDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const key = JSON.stringify(query);
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const next = await call('duplicates:status', {});
        if (alive) setStatus(next);
      } catch (cause) {
        if (alive) setError(describeError(cause));
      }
      if (alive) timer = setTimeout(() => void poll(), 2000);
    }
    void poll();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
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
