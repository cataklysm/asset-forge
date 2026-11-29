import { useEffect, useRef } from 'react';
import type { DuplicateQuery } from '@assetforge/contracts';
import { call } from '../api';
import { useDuplicateValue } from './useDuplicateValue';

/** @returns current counters independently of the catalog's expensive matching reads */
function readStatus() {
  return call('duplicates:status', {});
}
/** @param query current group page @returns bounded group summaries */
function readGroups(query: DuplicateQuery) {
  return call('duplicates:list', query);
}
/** @param query current detail page @returns bounded comparison data */
function readDetail(query: DuplicateQuery & { id: string }) {
  return call('duplicates:group', query);
}

const EMPTY_GROUPS = { items: [], total: 0 };

/** Bounded catalog pages, with stale-response guards and polling only while mounted. */
export function useDuplicates(query: DuplicateQuery, groupId: string | null, detailOffset: number) {
  const counters = useDuplicateValue('index', {}, readStatus, true, true);
  const ready = counters.value !== null;
  const groups = useDuplicateValue(JSON.stringify(query), query, readGroups, ready);
  const detailQuery = { ...query, id: groupId ?? '', offset: detailOffset, limit: 50 };
  const detail = useDuplicateValue(JSON.stringify(detailQuery), detailQuery, readDetail, ready && groupId !== null);
  const revision = counters.value?.revision;
  const previousRevision = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (previousRevision.current !== undefined && revision !== previousRevision.current) {
      groups.refresh();
      detail.refresh();
    }
    previousRevision.current = revision;
  }, [revision, groups.refresh, detail.refresh]);
  return {
    status: counters.value,
    groups: groups.value ?? EMPTY_GROUPS,
    detail: detail.value,
    error: counters.error ?? groups.error ?? detail.error,
    loading: groups.value === null,
    refresh: counters.refresh,
  };
}
