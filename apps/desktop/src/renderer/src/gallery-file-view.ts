import type { FileAssetFilter, FileListFilter } from '@assetforge/contracts';
import { captionTargetFilter } from './components/CaptionFilter';
import { toFileQuery, type AssetFilters, type AssetView, type FileFilters } from './list-state';
import { NO_SELECTION, type FileSelection } from './selection';

// The gallery's file view: while a file kind is chosen the gallery lists the matching files of all assets. Its
// filters are the gallery's; these functions map them onto the file list and keep the kept state apart.

/** The scope of the file view: the files of all assets. */
export const ALL_FILES = { kind: 'all' } as const;

/** The file view's kept state; the shell keeps it beside the asset list state. */
export interface GalleryFilesState {
  /** Grid or table. */
  view: AssetView;
  /** The scroll offset of the file list. */
  scrollOffset: number;
  /** The index of the file whose asset was opened last; null when the list was left another way. */
  openedIndex: number | null;
  /** The selected files. */
  selection: FileSelection;
}

/** The file view's state before anything was done in it. */
export const NO_GALLERY_FILES: GalleryFilesState = {
  view: 'grid',
  scrollOffset: 0,
  openedIndex: null,
  selection: NO_SELECTION,
};

/** The filters that only the file view has; dropped when the kind goes back to `Any`. */
const FILE_VIEW_ONLY = ['caption', 'proposals'] as const;

/**
 * Whether the gallery shows files instead of assets.
 *
 * @param filters the gallery filters
 * @returns true while a file kind is chosen
 */
export function isFileView(filters: AssetFilters): boolean {
  return filters.fileKind !== '';
}

/**
 * The gallery filters as the file browser's filters: the kind and role of the file, the tags of the file or its
 * asset, and the file view's caption and proposal choices. The search belongs to the asset filter.
 *
 * @param filters the gallery filters
 * @returns the file filters
 */
export function galleryFileFilters(filters: AssetFilters): FileFilters {
  return {
    query: '',
    role: filters.fileRole,
    kind: filters.fileKind,
    tagNames: filters.tagNames,
    ...(filters.tagLabels === undefined ? {} : { tagLabels: filters.tagLabels }),
    proposals: filters.proposals ?? false,
    caption: filters.caption ?? '',
  };
}

/**
 * The properties the asset of a listed file must have: the set ones of type, status, project and search.
 *
 * @param filters the gallery filters
 * @param query the search as debounced and trimmed
 * @returns the asset filter; an empty object when none is set
 */
export function galleryAssetFilter(filters: AssetFilters, query: string): FileAssetFilter {
  const text = query.trim();
  return {
    ...(filters.typeId === '' ? {} : { typeId: filters.typeId }),
    ...(filters.status === '' ? {} : { status: filters.status }),
    ...(filters.projectId === '' ? {} : { projectId: filters.projectId }),
    ...(text === '' ? {} : { query: text }),
  };
}

/**
 * The target of `Analyse all` and `Caption all` in file view: the listed files without the list-only proposal
 * filters.
 *
 * @param filters the gallery filters
 * @param query the search as debounced and trimmed
 * @returns the file list filter
 */
export function galleryFileTarget(filters: AssetFilters, query: string): FileListFilter {
  return {
    ...toFileQuery(ALL_FILES, galleryFileFilters(filters)),
    ...captionTargetFilter(filters.caption ?? ''),
    asset: galleryAssetFilter(filters, query),
  };
}

/**
 * The gallery filters after a change; going back to `Any` drops the file view's own filters.
 *
 * @param filters the current filters
 * @param change the changed values
 * @returns the new filters
 */
export function changeGalleryFilters(filters: AssetFilters, change: Partial<AssetFilters>): AssetFilters {
  const next = { ...filters, ...change };
  if (isFileView(next)) return next;
  for (const name of FILE_VIEW_ONLY) delete next[name];
  return next;
}

/** The filters that never change the asset list. */
const FILE_LIST_ONLY: readonly string[] = ['fileKind', 'caption', 'proposals', 'tagLabels'];

/**
 * Whether a change of the gallery filters changes the asset list as well.
 *
 * @param change the changed values
 * @returns true when a value other than the kind and the file view's own filters changed
 */
export function changesAssetList(change: Partial<AssetFilters>): boolean {
  return Object.keys(change).some((name) => !FILE_LIST_ONLY.includes(name));
}

/**
 * The gallery filters as the asset list sees them: without a kind and the file view's own filters, so entering or
 * leaving the file view keeps the asset list.
 *
 * @param filters the gallery filters
 * @returns the filters of the asset list
 */
export function assetListFilters(filters: AssetFilters): AssetFilters {
  const { caption: _caption, proposals: _proposals, ...rest } = filters;
  return { ...rest, fileKind: '' };
}
