import type { MutableRefObject, SetStateAction } from 'react';
import type { AnalysisTarget } from '@assetforge/contracts';
import type { FileViewFilters } from '../components/AssetToolbar';
import { TOP } from '../components/file-browser-state';
import {
  changeGalleryFilters,
  changesAssetList,
  galleryFileTarget,
  isFileView,
  type GalleryFilesState,
} from '../gallery-file-view';
import type { ViewPosition, ViewRestore } from '../hooks/useVirtualRows';
import { toAssetQuery, type AssetFilters, type AssetListState } from '../list-state';

// How the gallery's filters change, between the asset list and its file view, and what `Analyse all` targets.

/** What a filter change reads and changes. */
export interface FilterChangeDependencies {
  /** The asset list's kept state. */
  state: AssetListState;
  /** Hands a changed asset list state to the shell. */
  onStateChange(next: AssetListState): void;
  /** Changes the file view's kept state. */
  onFilesChange(change: SetStateAction<GalleryFilesState>): void;
  /** Where the next mounted asset view starts. */
  restore: MutableRefObject<ViewRestore>;
  /** The mounted asset view's position, when it is the displayed one. */
  currentPosition(): ViewPosition | null;
}

/**
 * Changes some gallery filters. A change of the asset list starts it at the top; entering the file view keeps where
 * the asset list was, so `Any` returns there; every change in or into the file view starts the file list at the top.
 *
 * @param dependencies the kept states, their changes, the restore ref and the asset view's position
 * @param change the changed values
 */
export function applyFilterChange(dependencies: FilterChangeDependencies, change: Partial<AssetFilters>): void {
  const { state, restore } = dependencies;
  const filters = changeGalleryFilters(state.filters, change);
  const inFiles = isFileView(state.filters);
  let { scrollOffset, openedIndex } = state;
  if (changesAssetList(change)) {
    restore.current = TOP;
    scrollOffset = 0;
    openedIndex = null;
  } else if (!inFiles && isFileView(filters)) {
    scrollOffset = dependencies.currentPosition()?.scrollOffset ?? scrollOffset;
    openedIndex = null;
    restore.current = { scrollOffset, index: null, focus: false };
  }
  if (inFiles || isFileView(filters)) {
    dependencies.onFilesChange((current) => ({ ...current, scrollOffset: 0, openedIndex: null }));
  }
  dependencies.onStateChange({ ...state, filters, scrollOffset, openedIndex });
}

/**
 * The file view's own filters for the toolbar.
 *
 * @param filters the gallery filters
 * @param setFilter changes some of them
 * @returns the proposal and Caption filters with their changes
 */
export function fileViewFiltersOf(
  filters: AssetFilters,
  setFilter: (change: Partial<AssetFilters>) => void,
): FileViewFilters {
  const proposals = filters.proposals ?? false;
  return {
    proposals,
    onToggleProposals: () => setFilter({ proposals: !proposals }),
    caption: filters.caption ?? '',
    onCaption: (caption) => setFilter({ caption }),
  };
}

/**
 * The target of `Analyse all` and `Caption all`: the matching assets, or in the file view the matching files.
 *
 * @param filters the gallery filters with the debounced search
 * @returns the target
 */
export function galleryTarget(filters: AssetFilters): AnalysisTarget {
  return isFileView(filters)
    ? { kind: 'fileFilter', filter: galleryFileTarget(filters, filters.query) }
    : { kind: 'assetFilter', filter: toAssetQuery(filters) };
}
