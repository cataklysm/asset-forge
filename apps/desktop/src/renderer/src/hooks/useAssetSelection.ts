import { useEffect, useRef, useState } from 'react';
import type { AssetSummary } from '@assetforge/contracts';
import { failedSelectablePages, freshSelected, selectableFiles } from '../components/file-browser-state';
import type { AssetListState } from '../list-state';
import { slotAt } from '../paged-list';
import {
  clickSelect,
  dropSelected,
  NO_SELECTION,
  refreshSelected,
  selectAll,
  toggleSelect,
  type Selection,
} from '../selection';
import type { PagedList } from './usePagedList';

// The multi-select of the asset gallery: the checkbox, ctrl and shift clicks, Space, Ctrl+A and Escape over the loaded
// pages, kept in the shell's list state. A plain click opens an asset and never selects.

/** An asset selection. */
export type AssetSelectionValue = Selection<AssetSummary>;

/** What the selection reads. */
export interface AssetSelectionDependencies {
  /** The gallery's kept state, which holds the selection. */
  state: AssetListState;
  /** Hands a changed state to the shell. */
  onStateChange(next: AssetListState): void;
  /** The displayed asset list. */
  paged: PagedList<AssetSummary>;
  /** The key of the filters, without the reload token. */
  filterKey: string;
}

/** The selection and its actions for the views. */
export interface AssetSelectionController {
  /** The kept selection. */
  selection: AssetSelectionValue;
  /** Whether all matching pages are being read for selection. */
  selecting: boolean;
  /** A ctrl or shift click on a loaded item, or a shift click on its checkbox. */
  onClickItem(index: number, modifiers: { ctrl: boolean; shift: boolean }): void;
  /** Toggles one item (its checkbox or Space). */
  onToggle(index: number): void;
  /** Ctrl+A: loads all pages, then selects their assets. */
  onSelectAll(): void;
  /** Escape: clears the selection; true when there was one. */
  onClear(): boolean;
  /** Clears the selection. */
  clear(): void;
  /** Removes assets from the selection. */
  drop(ids: Iterable<string>): void;
}

/**
 * Keeps the gallery's selection and its upkeep: the shift anchor is dropped on a filter change, selected assets show
 * their latest records, and Ctrl+A selects once all pages have settled.
 *
 * @param dependencies the kept state, the list and the filter key
 * @returns the selection and its actions
 */
export function useAssetSelection(dependencies: AssetSelectionDependencies): AssetSelectionController {
  const latest = useRef(dependencies);
  latest.current = dependencies;
  const [selectAllRequest, setSelectAllRequest] = useState(0);
  const [selecting, setSelecting] = useState(false);
  const selectionLoading = useRef(false);

  useSelectionUpkeep(latest, selectAllRequest, dependencies.paged.pending);

  return {
    selection: dependencies.state.selection,
    selecting,
    onClickItem: (index, modifiers) =>
      commit(latest, clickSelect(currentOf(latest), index, itemAtOf(latest), modifiers)),
    onToggle: (index) => commit(latest, toggleSelect(currentOf(latest), index, itemAtOf(latest))),
    onSelectAll: () => {
      if (selectionLoading.current) return;
      selectionLoading.current = true;
      setSelecting(true);
      startSelectAll(latest, () => setSelectAllRequest((count) => count + 1)).finally(() => {
        selectionLoading.current = false;
        setSelecting(false);
      });
    },
    onClear: () => {
      if (currentOf(latest).selected.size === 0) return false;
      commit(latest, NO_SELECTION);
      return true;
    },
    clear: () => commit(latest, NO_SELECTION),
    drop: (ids) => commit(latest, dropSelected(currentOf(latest), ids)),
  };
}

/**
 * The selection a change starts from.
 *
 * @param latest the latest dependencies
 * @returns the kept selection
 */
function currentOf(latest: { current: AssetSelectionDependencies }): AssetSelectionValue {
  return latest.current.state.selection;
}

/**
 * The loaded asset at a list index.
 *
 * @param latest the latest dependencies
 * @returns a reader that answers null for an unloaded index
 */
function itemAtOf(latest: { current: AssetSelectionDependencies }): (index: number) => AssetSummary | null {
  return (index) => {
    const slot = slotAt(latest.current.paged.state, index);
    return slot.kind === 'loaded' ? slot.item : null;
  };
}

/**
 * Writes a selection into the kept state. The latest state is updated at once, so two changes in one commit build on
 * each other.
 *
 * @param latest the latest dependencies
 * @param selection the new selection
 */
function commit(latest: { current: AssetSelectionDependencies }, selection: AssetSelectionValue): void {
  const current = latest.current.state;
  if (selection === current.selection) return;
  const next: AssetListState = { ...current, selection };
  latest.current = { ...latest.current, state: next };
  latest.current.onStateChange(next);
}

/**
 * Ctrl+A: asks failed pages again, loads all pages and then asks for the selection.
 *
 * @param latest the latest dependencies
 * @param settled called once the pages have settled
 */
function startSelectAll(latest: { current: AssetSelectionDependencies }, settled: () => void): Promise<void> {
  const { paged } = latest.current;
  for (const page of failedSelectablePages(paged.state)) paged.retry(page);
  return paged.loadThrough(Number.POSITIVE_INFINITY).then(settled, () => {
    // The list changed or unmounted first; nothing is selected.
  });
}

/**
 * The effects of the selection: the anchor on a filter change, fresh records and the Ctrl+A result.
 *
 * @param latest the latest dependencies
 * @param selectAllRequest counts the Ctrl+A requests whose pages have settled
 * @param pending whether the list is loading; a request waits for it to end
 */
function useSelectionUpkeep(
  latest: { current: AssetSelectionDependencies },
  selectAllRequest: number,
  pending: boolean,
): void {
  const { filterKey, paged } = latest.current;
  const lastFilterKey = useRef(filterKey);
  useEffect(() => {
    if (lastFilterKey.current === filterKey) return;
    lastFilterKey.current = filterKey;
    const { selection } = latest.current.state;
    if (selection.anchor === null) return;
    commit(latest, { ...selection, anchor: null });
  }, [filterKey, latest]);

  useEffect(() => {
    const { state } = latest.current;
    if (state.selection.selected.size === 0) return;
    const fresh = freshSelected(state.selection.selected, paged.state);
    if (fresh.length > 0) commit(latest, refreshSelected(state.selection, fresh));
  }, [paged.state, latest]);

  const handled = useRef(0);
  useEffect(() => {
    if (selectAllRequest === handled.current) return;
    const { paged: current } = latest.current;
    // A list still loading answers the request once it has settled.
    if (current.pending || current.state.total === null) return;
    handled.current = selectAllRequest;
    // A page that failed again keeps its Retry slot, and the selection stays as it was.
    if (failedSelectablePages(current.state).length > 0) return;
    commit(latest, selectAll(selectableFiles(current.state, current.state.total)));
  }, [selectAllRequest, pending, latest]);
}
