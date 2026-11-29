import { useRef, type MutableRefObject } from 'react';
import type { ViewHandle, ViewRestore } from '../hooks/useVirtualRows';
import type { AssetView } from '../list-state';
import { TOP } from './file-browser-state';

// Where the file browser's next mounted view starts after the host changed its filters or its view. A plain
// reload never remounts the view (it refreshes in place), so it needs no rule.

/** What the restore rules look at, as of the current render. */
export interface RestoreInputs {
  /** Where the next mounted view starts; changed in place. */
  restore: MutableRefObject<ViewRestore>;
  /** The handle of the mounted view. */
  position: MutableRefObject<ViewHandle | null>;
  /** The key of the filters. */
  filterKey: string;
  /** The key of the displayed list. */
  listKey: string;
  /** The view the host asks for. */
  view: AssetView;
  /** The host's reload signal. */
  reloadToken: number;
}

/**
 * Sets where the next mounted view starts when the host changed something since the last render: other filters
 * start at the top, unless they changed together with a reload (a tag rename rewrites a filter on the renamed
 * tag), which keeps the scroll offset; another view starts at the first item the old one showed.
 *
 * @param inputs the restore ref, the view handle and the current keys, view and reload signal
 */
export function useRestoreRules(inputs: RestoreInputs): void {
  const { restore, position, filterKey, listKey, view, reloadToken } = inputs;
  const last = useRef({ filterKey, view, reloadToken });
  const previous = last.current;
  if (previous.filterKey !== filterKey) restore.current = filtersChanged(inputs, previous.reloadToken !== reloadToken);
  if (previous.view !== view) {
    const shownKey = `${listKey}|${previous.view}`;
    const current = position.current?.viewKey === shownKey ? position.current.get() : null;
    restore.current = { scrollOffset: 0, index: current?.firstIndex ?? null, focus: false };
  }
  last.current = { filterKey, view, reloadToken };
}

/**
 * Where the next view starts after the filters changed.
 *
 * @param inputs the view handle and the keys of the displayed list
 * @param reloaded whether the reload signal changed in the same render
 * @returns the top, or the scroll offset of the mounted view after a reload
 */
function filtersChanged(inputs: RestoreInputs, reloaded: boolean): ViewRestore {
  if (!reloaded) return TOP;
  const shownKey = `${inputs.listKey}|${inputs.view}`;
  const current = inputs.position.current?.viewKey === shownKey ? inputs.position.current.get() : null;
  return { scrollOffset: current?.scrollOffset ?? 0, index: null, focus: false };
}
