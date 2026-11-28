import { useRef, type MutableRefObject, type RefObject } from 'react';
import type { ViewHandle, ViewRestore } from '../hooks/useVirtualRows';
import type { AssetView } from '../list-state';
import { reloadRestore, TOP } from './file-browser-state';

// Where the file browser's next mounted view starts after the host changed its filters, its view or its reload token.

/** What the restore rules look at, as of the current render. */
export interface RestoreInputs {
  /** Where the next mounted view starts; changed in place. */
  restore: MutableRefObject<ViewRestore>;
  /** The handle of the mounted view. */
  position: MutableRefObject<ViewHandle | null>;
  /** The browser's element, where a focused item is looked for. */
  container: RefObject<HTMLElement | null>;
  /** The key of the filters without the reload token. */
  filterKey: string;
  /** The key of the displayed list. */
  listKey: string;
  /** The view the host asks for. */
  view: AssetView;
  /** The host's reload token. */
  reloadToken: number;
}

/**
 * Sets where the next mounted view starts when the host changed something since the last render: other filters
 * start at the top, another view starts at the first item the old one showed, and a reload keeps the position and
 * the focused item. A reload in the same render as another change wins.
 *
 * @param inputs the restore ref, the view handle, the container and the current keys, view and token
 */
export function useRestoreRules(inputs: RestoreInputs): void {
  const { restore, position, filterKey, listKey, view, reloadToken } = inputs;
  const last = useRef({ filterKey, view, reloadToken });
  const previous = last.current;
  if (previous.filterKey !== filterKey) restore.current = TOP;
  if (previous.view !== view) {
    const shownKey = `${listKey}|${previous.view}`;
    const current = position.current?.viewKey === shownKey ? position.current.get() : null;
    restore.current = { scrollOffset: 0, index: current?.firstIndex ?? null, focus: false };
  }
  if (previous.reloadToken !== reloadToken) {
    restore.current = reloadRestore(position.current, `${listKey}|${view}`, inputs.container.current);
  }
  last.current = { filterKey, view, reloadToken };
}
