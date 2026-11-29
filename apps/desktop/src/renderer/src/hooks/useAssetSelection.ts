import { useEffect, useRef, useState } from 'react';
import type { AssetSummary } from '@assetforge/contracts';
import { failedSelectablePages, freshSelected, selectableFiles } from '../components/file-browser-state';
import type { AssetListState } from '../list-state';
import { slotAt } from '../paged-list';
import {
  clickSelect,
  dropSelected,
  MAX_SELECTION,
  NO_SELECTION,
  refreshSelected,
  selectAll,
  toggleSelect,
  type Selection,
} from '../selection';
import type { PagedList } from './usePagedList';

// The multi-select of the asset gallery: click, ctrl and shift selection, Space, Ctrl+A and Escape over the loaded
// pages, kept in the shell's list state. `selectedId` stays the asset the Selection column shows.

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
  /** The asset of `state.selectedId` as last seen; null when unknown. */
  selectedAsset: AssetSummary | null;
}

/** The selection and its actions for the views. */
export interface AssetSelectionController {
  /** The selection as shown: the kept one, or the single asset of `selectedId` while none is kept. */
  selection: AssetSelectionValue;
  /** A click on a loaded item. */
  onClickItem(index: number, asset: AssetSummary, modifiers: { ctrl: boolean; shift: boolean }): void;
  /** Toggles one item (Space). */
  onToggle(index: number): void;
  /** Focus reached an item; selects it while at most one asset is selected, unless a pointer caused it. */
  onFocusItem(index: number, asset: AssetSummary): void;
  /** A pointer went down on an item: the focus it causes does not select. */
  onPointerDown(): void;
  /** Ctrl+A: loads the pages up to MAX_SELECTION, then selects their assets. */
  onSelectAll(): void;
  /** Escape: clears the selection; true when there was one. */
  onClear(): boolean;
  /** Clears the selection and the Selection column. */
  clear(): void;
  /** Removes assets from the selection. */
  drop(ids: Iterable<string>): void;
}

/**
 * The selection shown for a state: the kept one, else the single asset of `selectedId`.
 *
 * @param selection the kept selection
 * @param selectedAsset the asset of `selectedId`
 * @returns the selection to show and to start a change from
 */
function shownSelection(selection: AssetSelectionValue, selectedAsset: AssetSummary | null): AssetSelectionValue {
  if (selection.selected.size > 0 || selectedAsset === null) return selection;
  return { selected: new Map([[selectedAsset.id, selectedAsset]]), anchor: null };
}

/**
 * The asset the Selection column shows after a change.
 *
 * @param selection the new selection
 * @param preferred the asset just touched; null for none
 * @returns null for an empty selection, the only asset, else the touched one when selected, else the last selected
 */
function primaryOf(selection: AssetSelectionValue, preferred: string | null): string | null {
  const ids = [...selection.selected.keys()];
  if (ids.length <= 1) return ids[0] ?? null;
  return preferred !== null && selection.selected.has(preferred) ? preferred : ids[ids.length - 1]!;
}

/** The flag that tells a focus caused by a pointer from a keyboard focus. */
interface PointerFlag {
  /** A pointer went down: the flag is set until the press ends, the window loses focus or a key is pressed. */
  press(): void;
  /** Clears the flag and removes the listeners of the press. */
  release(): void;
  /** Whether a press is under way. */
  pressed(): boolean;
}

/**
 * The pointer flag with its listeners. A press that never becomes a click (released outside the window or dragged
 * off the tile) must not mute the next keyboard focus, so the mouse release, the window losing focus and any key
 * end it. One press adds one set of listeners, and whichever event comes first removes all of them.
 *
 * @returns the flag; its functions are stable
 */
function usePointerFlag(): PointerFlag {
  const stop = useRef<(() => void) | null>(null);
  const flag = useRef<PointerFlag | null>(null);
  if (flag.current === null) {
    const release = () => {
      stop.current?.();
      stop.current = null;
    };
    flag.current = {
      release,
      pressed: () => stop.current !== null,
      press: () => {
        release();
        document.addEventListener('mouseup', release);
        document.addEventListener('keydown', release, true);
        window.addEventListener('blur', release);
        stop.current = () => {
          document.removeEventListener('mouseup', release);
          document.removeEventListener('keydown', release, true);
          window.removeEventListener('blur', release);
        };
      },
    };
  }
  useEffect(() => flag.current?.release, []);
  return flag.current;
}

/**
 * Keeps the gallery's selection and its upkeep: the shift anchor is dropped on a filter change, selected assets show
 * their latest records, and Ctrl+A selects once the pages up to MAX_SELECTION have settled.
 *
 * @param dependencies the kept state, the list, the filter key and the shown asset
 * @returns the selection and its actions
 */
export function useAssetSelection(dependencies: AssetSelectionDependencies): AssetSelectionController {
  const latest = useRef(dependencies);
  latest.current = dependencies;
  const pointer = usePointerFlag();
  const [selectAllRequest, setSelectAllRequest] = useState(0);
  const shown = shownSelection(dependencies.state.selection, dependencies.selectedAsset);

  useSelectionUpkeep(latest, selectAllRequest, dependencies.paged.pending);

  return {
    selection: shown,
    onClickItem: (index, asset, modifiers) => {
      pointer.release();
      const next = clickSelect(currentOf(latest), index, itemAtOf(latest), modifiers);
      commit(latest, next, asset.id);
    },
    onToggle: (index) => {
      const asset = itemAtOf(latest)(index);
      if (asset !== null) commit(latest, toggleSelect(currentOf(latest), index, itemAtOf(latest)), asset.id);
    },
    onFocusItem: (index, asset) => {
      if (pointer.pressed()) return;
      focusItem(latest, index, asset);
    },
    onPointerDown: pointer.press,
    onSelectAll: () => startSelectAll(latest, () => setSelectAllRequest((count) => count + 1)),
    onClear: () => {
      if (currentOf(latest).selected.size === 0) return false;
      commit(latest, NO_SELECTION, null);
      return true;
    },
    clear: () => commit(latest, NO_SELECTION, null),
    drop: (ids) => commit(latest, dropSelected(currentOf(latest), ids), null),
  };
}

/**
 * The selection a change starts from.
 *
 * @param latest the latest dependencies
 * @returns the shown selection
 */
function currentOf(latest: { current: AssetSelectionDependencies }): AssetSelectionValue {
  return shownSelection(latest.current.state.selection, latest.current.selectedAsset);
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
 * @param touched the asset the user touched; null for none
 */
function commit(
  latest: { current: AssetSelectionDependencies },
  selection: AssetSelectionValue,
  touched: string | null,
): void {
  const current = latest.current.state;
  const selectedId = primaryOf(selection, touched);
  if (selection === current.selection && selectedId === current.selectedId) return;
  const next: AssetListState = { ...current, selection, selectedId };
  latest.current = { ...latest.current, state: next };
  latest.current.onStateChange(next);
}

/**
 * Focus reached an item: with at most one asset selected, that asset becomes the selection.
 *
 * @param latest the latest dependencies
 * @param index the item's index
 * @param asset the item
 */
function focusItem(latest: { current: AssetSelectionDependencies }, index: number, asset: AssetSummary): void {
  const current = currentOf(latest);
  if (current.selected.size > 1) return;
  const { selection } = latest.current.state;
  if (selection.selected.size === 1 && selection.selected.has(asset.id) && selection.anchor === index) return;
  commit(latest, { selected: new Map([[asset.id, asset]]), anchor: index }, asset.id);
}

/**
 * Ctrl+A: asks failed pages again, loads through MAX_SELECTION and then asks for the selection.
 *
 * @param latest the latest dependencies
 * @param settled called once the pages have settled
 */
function startSelectAll(latest: { current: AssetSelectionDependencies }, settled: () => void): void {
  const { paged } = latest.current;
  for (const page of failedSelectablePages(paged.state)) paged.retry(page);
  paged.loadThrough(MAX_SELECTION).then(settled, () => {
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
    commit(latest, { ...selection, anchor: null }, latest.current.state.selectedId);
  }, [filterKey, latest]);

  useEffect(() => {
    const { state } = latest.current;
    if (state.selection.selected.size === 0) return;
    const fresh = freshSelected(state.selection.selected, paged.state);
    if (fresh.length > 0) commit(latest, refreshSelected(state.selection, fresh), state.selectedId);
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
    commit(latest, selectAll(selectableFiles(current.state, current.state.total)), latest.current.state.selectedId);
  }, [selectAllRequest, pending, latest]);
}
