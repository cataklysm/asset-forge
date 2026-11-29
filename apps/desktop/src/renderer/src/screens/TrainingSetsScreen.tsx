import { Plus } from 'lucide-react';
import { useState } from 'react';
import type { TrainingSetSummary } from '@assetforge/contracts';
import { call } from '../api';
import { NewTrainingSetDialog } from '../components/NewTrainingSetDialog';
import { Page } from '../components/Page';
import { ListRetry } from '../components/PageFailure';
import { SearchField } from '../components/SearchField';
import { TrainingSetView } from '../components/TrainingSetView';
import { SEARCH_DEBOUNCE_MS, useDebouncedValue } from '../hooks/useDebouncedValue';
import { usePagedList } from '../hooks/usePagedList';
import {
  memberCount,
  NEW_TRAINING_SET_LABEL,
  NO_MATCHING_TRAINING_SETS_TEXT,
  NO_TRAINING_SETS_TEXT,
  SEARCH_TRAINING_SETS_LABEL,
  TRAINING_SETS_LABEL,
  TRAINING_SETS_LIST_LABEL,
} from '../labels/training-sets';
import { PAGE_SIZE, type PagedState } from '../paged-list';
import { failedFirstEntry } from '../paged-view';
import { BORDER, BUTTON, ITEM_HOVER, MUTED } from '../ui';

/** The props of {@link TrainingSetsScreen}. */
interface Props {
  /** The set shown; absent shows the list. */
  setId?: string;
  /** Opens a set, or the list with null. */
  onOpenSet(id: string | null): void;
}

/**
 * The pages that cover a total, one after the other.
 *
 * @param total the number of sets, or null while unknown
 * @returns the page indexes
 */
function pagesOf(total: number | null): number[] {
  return Array.from({ length: Math.max(1, Math.ceil((total ?? 0) / PAGE_SIZE)) }, (_, page) => page);
}

/**
 * The sets loaded so far, in list order.
 *
 * @param state the paged list
 * @returns the loaded sets
 */
function loadedSets(state: PagedState<TrainingSetSummary>): TrainingSetSummary[] {
  const sets: TrainingSetSummary[] = [];
  for (let page = 0; state.pages.has(page); page += 1) {
    const entry = state.pages.get(page);
    if (entry?.status === 'loaded') sets.push(...entry.items);
  }
  return sets;
}

/** The sets of the current query, paged. */
interface SetPages {
  total: number | null;
  sets: TrainingSetSummary[];
  failed: ReturnType<typeof failedFirstEntry>;
  retry(page: number): void;
}

/**
 * Loads the sets of a query page by page, as many pages as the total needs.
 *
 * @param query the debounced query
 * @returns the loaded sets, the total and the failure of the first page
 */
function useTrainingSetPages(query: string): SetPages {
  const [wanted, setWanted] = useState<readonly number[]>([0]);
  const paged = usePagedList<TrainingSetSummary>(
    JSON.stringify([query]),
    (offset, limit) => call('trainingSets:list', { offset, limit, ...(query !== '' && { query }) }),
    wanted,
  );
  const nextWanted = pagesOf(paged.state.total);
  if (nextWanted.join(',') !== wanted.join(',')) setWanted(nextWanted);
  return {
    total: paged.state.total,
    sets: loadedSets(paged.state),
    failed: failedFirstEntry(paged.state),
    retry: paged.retry,
  };
}

/**
 * The rows of the list; each opens its set.
 *
 * @param props the sets and the open callback
 * @returns the list
 */
function TrainingSetRows({ sets, onOpenSet }: { sets: TrainingSetSummary[]; onOpenSet(id: string): void }) {
  return (
    <ul aria-label={TRAINING_SETS_LIST_LABEL} className="min-h-0 flex-1 overflow-y-auto text-sm">
      {sets.map((set) => (
        <li key={set.id}>
          <button
            type="button"
            className={`flex w-full items-center justify-between gap-4 border-b px-2 py-3 text-left ${BORDER} ${ITEM_HOVER}`}
            onClick={() => onOpenSet(set.id)}
          >
            <span className="min-w-0 truncate font-medium text-text">{set.name}</span>
            <span className={`shrink-0 tabular-nums ${MUTED}`}>{memberCount(set.memberCount)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/**
 * The list of training sets with a search field and New.
 *
 * @param props the callback that opens a set
 * @returns the list page
 */
function TrainingSetList({ onOpenSet }: { onOpenSet(id: string): void }) {
  const [queryText, setQueryText] = useState('');
  const [creating, setCreating] = useState(false);
  const query = useDebouncedValue(queryText.trim(), SEARCH_DEBOUNCE_MS);
  const { total, sets, failed, retry } = useTrainingSetPages(query);
  const newButton = (
    <button type="button" className={BUTTON} onClick={() => setCreating(true)}>
      <Plus size={16} aria-hidden />
      {NEW_TRAINING_SET_LABEL}
    </button>
  );
  return (
    <Page title={TRAINING_SETS_LABEL} count={total} actions={newButton}>
      <div className="flex min-h-0 flex-1 flex-col gap-3">
        <div className="w-80">
          <SearchField
            label={SEARCH_TRAINING_SETS_LABEL}
            placeholder={SEARCH_TRAINING_SETS_LABEL}
            value={queryText}
            onChange={setQueryText}
          />
        </div>
        {failed !== null && <ListRetry failed={failed} onRetry={retry} />}
        {failed === null && total === 0 && (
          <p className={MUTED}>{query === '' ? NO_TRAINING_SETS_TEXT : NO_MATCHING_TRAINING_SETS_TEXT}</p>
        )}
        <TrainingSetRows sets={sets} onOpenSet={onOpenSet} />
      </div>
      <NewTrainingSetDialog
        open={creating}
        onClose={() => setCreating(false)}
        onCreated={(id) => {
          setCreating(false);
          onOpenSet(id);
        }}
      />
    </Page>
  );
}

/**
 * The training sets screen: the list, or one set when `setId` names it.
 *
 * @param props the open set and the callback that opens one
 * @returns the screen
 */
export function TrainingSetsScreen({ setId, onOpenSet }: Props) {
  if (setId === undefined) return <TrainingSetList onOpenSet={onOpenSet} />;
  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col p-6">
      <TrainingSetView key={setId} setId={setId} onBack={() => onOpenSet(null)} />
    </section>
  );
}
