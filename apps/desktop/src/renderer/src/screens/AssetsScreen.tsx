import { Plus } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState, type SetStateAction } from 'react';
import type { AssetSummary } from '@assetforge/contracts';
import { enqueueTitle } from '../analysis';
import { call, describeError } from '../api';
import { trashAssets } from '../asset-batch';
import { useAnalysisDialogs } from '../components/AnalysisDialogs';
import { AssetBatchBar } from '../components/AssetBatchBar';
import { AssetGrid, type AssetViewProps } from '../components/AssetGrid';
import { AssetSelection } from '../components/AssetSelection';
import { AssetTable } from '../components/AssetTable';
import { AssetToolbar } from '../components/AssetToolbar';
import { NewAssetDialog } from '../components/NewAssetDialog';
import { Page } from '../components/Page';
import { ListRetry } from '../components/PageFailure';
import { batchResult, ResultStrip, type BatchResult } from '../components/ResultStrip';
import { pagesForRows } from '../gallery';
import { assetListFilters, isFileView, type GalleryFilesState } from '../gallery-file-view';
import { useAssetSelection } from '../hooks/useAssetSelection';
import { SEARCH_DEBOUNCE_MS, useDebouncedValue } from '../hooks/useDebouncedValue';
import { useLoad } from '../hooks/useLoad';
import { usePagedList } from '../hooks/usePagedList';
import type { ViewPosition, ViewRestore, VisibleRows } from '../hooks/useVirtualRows';
import {
  hasFilters,
  listKey,
  readView,
  toAssetQuery,
  writeView,
  type AssetFilters,
  type AssetListState,
  type AssetView,
} from '../list-state';
import { findLoaded, PAGE_SIZE } from '../paged-list';
import { failedFirstEntry } from '../paged-view';
import { ASSETS_DELETED_VERB } from '../labels/asset-selection';
import { useRenamed, useTags } from '../tags-context';
import { useTrash } from '../trash-context';
import { BUTTON, MUTED } from '../ui';
import { GalleryFiles, type FileViewAnalysisHandlers } from './GalleryFiles';
import { applyFilterChange, fileViewFiltersOf, galleryTarget } from './gallery-filter-change';
import { renameInSummary } from './summary-rename';

// The asset gallery: filters, a virtualised grid or table with endless paging, and the Selection column.

const SKELETON_TILES = 6;

/** The rows the mounted view renders, with the view they belong to. */
type ViewRows = VisibleRows & { viewKey: string };

/**
 * The browser's local storage, if it can be reached.
 *
 * @returns the storage, or null when the browser refuses it
 */
function deviceStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/**
 * The pages the list needs: until the total is known only the page with the item to restore; then the pages of
 * the rows the mounted view renders. Rows reported by another view or list do not count.
 *
 * @param total the list's total; null until known
 * @param rows the rows last reported
 * @param viewKey the displayed view
 * @param bootPage the page with the item to restore
 * @returns the wanted page indexes
 */
function wantedPages(total: number | null, rows: ViewRows | null, viewKey: string, bootPage: number): number[] {
  if (total === null) return [bootPage];
  if (rows !== null && rows.viewKey === viewKey) return pagesForRows(rows.firstRow, rows.lastRow, rows.columns, total);
  return [];
}

/** The props of the gallery. */
interface Props {
  /** Filters, scroll offset, opened index and selection; kept by the shell so that they survive navigation. */
  state: AssetListState;
  /** Hands a changed state to the shell. */
  onStateChange(next: AssetListState): void;
  /** The file view's view, position and selection; kept by the shell beside `state`. */
  files: GalleryFilesState;
  /** Changes the file view's kept state. */
  onFilesChange(change: SetStateAction<GalleryFilesState>): void;
  /** Opens an asset. */
  onOpen(id: string): void;
}

/**
 * The asset gallery.
 *
 * @param props the kept list state, its change and the open action
 * @returns the screen
 */
export function AssetsScreen(props: Props) {
  const { state, onStateChange, onOpen, files, onFilesChange } = props;
  const [view, setView] = useState<AssetView>(() => readView(deviceStorage()));
  const [creating, setCreating] = useState(false);
  const [started, setStarted] = useState<string | null>(null);
  // One dialog tree for both views. The asset list shows no proposals: an accepted or discarded proposal changes
  // nothing there; the file view, while mounted, reads its files again and closes its file dialog for the settings.
  const fileViewAnalysis = useRef<FileViewAnalysisHandlers | null>(null);
  const analysis = useAnalysisDialogs({
    onStarted: (result) => setStarted(enqueueTitle(result)),
    onChanged: () => fileViewAnalysis.current?.onChanged(),
    onLeave: () => fileViewAnalysis.current?.onLeave(),
  });

  const types = useLoad(() => call('assetTypes:list', {}), []);
  // The title shows the size of the whole library, independent of the filters.
  const library = useLoad(() => call('assets:list', { limit: 1, offset: 0 }), []);

  const { filters } = state;
  // Only the text is debounced; selects and tags apply at once. Trimmed before it enters the
  // key, so a trailing space neither waits nor requests anything.
  const query = useDebouncedValue(filters.query.trim(), SEARCH_DEBOUNCE_MS);
  const effective: AssetFilters = { ...filters, query };
  // With a file kind chosen the gallery lists files; the asset list ignores the kind and stays loaded for `Any`.
  const fileView = isFileView(filters);
  const [fileTotal, setFileTotal] = useState<number | null>(null);
  const assetFilters = assetListFilters(effective);
  // A tag rename changes what the assets carry and what matches: the list reloads.
  const { renameToken } = useTags();
  const key = listKey(assetFilters, String(renameToken));

  // Where the next mounted view starts; read once by each view when it mounts.
  const restore = useRef<ViewRestore>({
    scrollOffset: state.scrollOffset,
    index: state.openedIndex,
    focus: state.openedIndex !== null,
  });
  const position = useRef<{ viewKey: string; get(): ViewPosition } | null>(null);
  const lastToken = useRef(renameToken);
  const [rows, setRows] = useState<ViewRows | null>(null);

  const fetchPage = useCallback(
    (offset: number, limit: number) => call('assets:list', { limit, offset, ...toAssetQuery(assetFilters) }),
    // `key` encodes every filter value used above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key],
  );

  // Until the total is known only the page with the item to restore is needed; then the pages
  // of the rows the mounted view renders. Rows reported by another view or list do not count.
  const bootPage = Math.floor((restore.current.index ?? 0) / PAGE_SIZE);
  const [wanted, setWanted] = useState<readonly number[]>([bootPage]);
  // Hidden in the file view, the asset list requests nothing; it loads when the kind goes back to `Any`.
  const paged = usePagedList<AssetSummary>(key, fetchPage, wanted, !fileView);
  const total = paged.state.total;
  // Keyed by the displayed list: while a new search loads, the old view stays mounted where it was.
  const viewKey = `${paged.state.key}|${view}`;
  /** The mounted view's position, when it is the displayed one. */
  const currentPosition = () => (position.current?.viewKey === viewKey ? position.current.get() : null);
  // The view reloaded after a rename starts where the displayed one is now; in the file view it is not mounted and
  // keeps where it was left.
  if (lastToken.current !== renameToken) {
    lastToken.current = renameToken;
    const current = currentPosition();
    if (!fileView) restore.current = { scrollOffset: current?.scrollOffset ?? 0, index: null, focus: false };
  }
  const nextWanted = wantedPages(total, rows, viewKey, bootPage);
  if (nextWanted.join(',') !== wanted.join(',')) setWanted(nextWanted);

  // Leaving the screen another way than by opening an asset still keeps the position; the file view keeps its own.
  const opened = useRef(false);
  const latest = useRef({ state, onStateChange, viewKey, fileView });
  latest.current = { state, onStateChange, viewKey, fileView };
  useEffect(
    () => () => {
      const current = latest.current;
      if (opened.current || current.fileView || position.current?.viewKey !== current.viewKey) return;
      current.onStateChange({ ...current.state, scrollOffset: position.current.get().scrollOffset, openedIndex: null });
    },
    [],
  );

  // The selected asset as last seen, for when no loaded page holds it (any more).
  const lastSelected = useRef<AssetSummary | null>(null);
  // Renders a changed copy at once, not only with the next render of the reload; the ref holds no state.
  const [, showRenamedCopy] = useReducer((renders: number) => renders + 1, 0);
  // The reload reaches the loaded pages; this copy follows the rename here.
  useRenamed((change) => {
    const asset = lastSelected.current;
    if (asset === null) return;
    const renamed = renameInSummary(asset, change);
    if (renamed === asset) return;
    lastSelected.current = renamed;
    showRenamedCopy();
  });
  const loadedSelection = findLoaded(paged.state, state.selectedId);
  // A loaded page holds the newest copy, also of an asset selected before this mount.
  const loadedItem = loadedSelection?.item ?? null;
  useLayoutEffect(() => {
    if (loadedItem !== null) lastSelected.current = loadedItem;
  }, [loadedItem]);
  const selectedAsset =
    loadedSelection?.item ?? (lastSelected.current?.id === state.selectedId ? lastSelected.current : null);

  const picks = useAssetSelection({
    state,
    onStateChange,
    paged,
    filterKey: listKey(assetFilters, ''),
    selectedAsset,
  });
  const trash = useTrash();
  const [result, setResult] = useState<BatchResult | null>(null);
  const deleting = useRef(false);
  const [deletingNow, setDeletingNow] = useState(false);
  const several = picks.selection.selected.size > 1;

  const typeItems = types.data ?? [];
  const typeName = (id: string) => typeItems.find((type) => type.id === id)?.name ?? '–';

  /**
   * Changes some filters; see `applyFilterChange`.
   *
   * @param change the changed values
   */
  function setFilter(change: Partial<AssetFilters>) {
    applyFilterChange({ state, onStateChange, onFilesChange, restore, currentPosition }, change);
  }

  /** Switches the view; the new one starts at the first item the old one showed, and the choice is kept on the device. */
  function switchView(next: AssetView) {
    if (next === view) return;
    const current = currentPosition();
    restore.current = { scrollOffset: 0, index: current?.firstIndex ?? null, focus: false };
    writeView(deviceStorage(), next);
    setView(next);
  }

  const onRows = useCallback(
    (visible: VisibleRows) =>
      setRows((previous) =>
        previous !== null &&
        previous.viewKey === viewKey &&
        previous.firstRow === visible.firstRow &&
        previous.lastRow === visible.lastRow &&
        previous.columns === visible.columns
          ? previous
          : { ...visible, viewKey },
      ),
    [viewKey],
  );

  /** The selected asset went to the trash: the selection is dropped and the list reads again. */
  function afterTrashed() {
    lastSelected.current = null;
    picks.clear();
    paged.refresh();
  }

  /**
   * The selected asset was merged away: the selection is dropped and the target opens.
   *
   * @param targetId the asset that took the files
   */
  function afterMerged(targetId: string) {
    lastSelected.current = null;
    picks.clear();
    onOpen(targetId);
  }

  /**
   * Moves assets to the trash without asking: the trashed ones leave the selection, the list and the trash count
   * read again, and failures are listed in the strip. One batch at a time.
   *
   * @param assets the assets to trash
   */
  async function deleteAssets(assets: readonly AssetSummary[]) {
    if (deleting.current) return;
    deleting.current = true;
    setDeletingNow(true);
    setResult(null);
    try {
      const outcome = await trashAssets(assets);
      if (lastSelected.current !== null && outcome.doneIds.includes(lastSelected.current.id))
        lastSelected.current = null;
      picks.drop(outcome.doneIds);
      setResult(batchResult(outcome.doneIds.length, ASSETS_DELETED_VERB, outcome.failures));
      trash.refresh();
      paged.refresh();
    } catch (caught) {
      setResult({ title: describeError(caught), failures: [] });
    } finally {
      deleting.current = false;
      setDeletingNow(false);
    }
  }

  /**
   * The Delete key on an asset: the selection when the asset is in it, else the asset alone.
   *
   * @param asset the focused asset
   */
  function deleteKey(asset: AssetSummary) {
    const selected = picks.selection.selected;
    void deleteAssets(selected.has(asset.id) ? [...selected.values()] : [asset]);
  }

  /** Opens an asset; the shell keeps where the gallery was. */
  function openAsset(index: number | null, asset: AssetSummary, scrollOffset: number) {
    opened.current = true;
    lastSelected.current = asset;
    onStateChange({ ...state, scrollOffset, openedIndex: index, selectedId: asset.id });
    onOpen(asset.id);
  }

  /** Opens the selected asset from the Selection column. */
  function openSelected() {
    if (selectedAsset === null) return;
    const scrollOffset =
      position.current?.viewKey === viewKey ? position.current.get().scrollOffset : state.scrollOffset;
    openAsset(loadedSelection?.index ?? null, selectedAsset, scrollOffset);
  }

  const failedPage = failedFirstEntry(paged.state);
  const filtered = hasFilters(effective);
  const viewProps: AssetViewProps | null =
    total === null || total === 0
      ? null
      : {
          viewKey,
          paged: paged.state,
          total,
          restore: restore.current,
          typeName,
          selection: picks.selection,
          onClickItem: picks.onClickItem,
          onToggle: picks.onToggle,
          onFocusItem: picks.onFocusItem,
          onPointerDown: picks.onPointerDown,
          onSelectAll: picks.onSelectAll,
          onClear: picks.onClear,
          onDeleteKey: deleteKey,
          onOpen: openAsset,
          onRows,
          onRetry: paged.retry,
          positionRef: position,
        };
  const errors = [types.error, library.error].filter((message): message is string => message !== null);

  const toolbar = (
    <AssetToolbar
      filters={filters}
      onFilterChange={setFilter}
      types={typeItems}
      analysisBlocked={analysis.blocked}
      onAnalyseAll={() => analysis.start(galleryTarget(effective))}
      onCaptionAll={() => analysis.captionStart(galleryTarget(effective))}
      view={fileView ? files.view : view}
      onSwitchView={fileView ? (next) => onFilesChange((current) => ({ ...current, view: next })) : switchView}
      total={fileView ? fileTotal : total}
      {...(fileView ? { fileView: fileViewFiltersOf(filters, setFilter) } : {})}
      errors={errors}
      started={started}
      onDismissStarted={() => setStarted(null)}
    />
  );

  return (
    <Page
      title="Assets"
      count={library.data?.total ?? null}
      countTitle="Assets in the library"
      actions={
        <button
          type="button"
          className={BUTTON}
          onClick={() => {
            // A failed load of the types would leave the form's type select empty: it is tried again.
            if (types.error !== null) types.reload();
            setCreating(true);
          }}
        >
          <Plus size={16} aria-hidden />
          New asset
        </button>
      }
      toolbar={toolbar}
      detail={
        fileView || several ? undefined : (
          <AssetSelection
            asset={selectedAsset}
            typeName={typeName}
            onOpen={openSelected}
            analyseBlocked={analysis.blocked}
            onAnalyse={(assetId) => analysis.start({ kind: 'asset', assetId })}
            onCaption={(assetId) => analysis.captionStart({ kind: 'asset', assetId })}
            onTrashed={afterTrashed}
            onMerged={afterMerged}
          />
        )
      }
    >
      {fileView ? (
        <GalleryFiles
          filters={filters}
          query={query}
          files={files}
          onFilesChange={onFilesChange}
          onOpen={onOpen}
          onTotal={setFileTotal}
          analysis={analysis}
          analysisHandlers={fileViewAnalysis}
        />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col" aria-busy={paged.pending || undefined}>
          <AssetBatchBar
            assets={[...picks.selection.selected.values()]}
            busy={deletingNow}
            onDelete={(assets) => void deleteAssets(assets)}
            onClear={picks.clear}
          />
          {result !== null && (
            <ResultStrip title={result.title} failures={result.failures} onDismiss={() => setResult(null)} />
          )}
          {failedPage !== null ? (
            <ListRetry failed={failedPage} onRetry={paged.retry} />
          ) : total === null ? (
            <div className="flex flex-wrap gap-4" aria-busy="true">
              {Array.from({ length: SKELETON_TILES }, (_, i) => (
                <div key={i} data-skeleton="" className="h-[320px] w-[240px] animate-pulse rounded-tile bg-raised" />
              ))}
            </div>
          ) : viewProps === null ? (
            <p className={MUTED}>{filtered ? 'No matching assets' : 'No assets'}</p>
          ) : view === 'grid' ? (
            <AssetGrid key={viewKey} {...viewProps} />
          ) : (
            <AssetTable key={viewKey} {...viewProps} />
          )}
        </div>
      )}
      <NewAssetDialog
        open={creating}
        types={typeItems}
        typesError={types.error}
        onRetryTypes={types.reload}
        onClose={() => setCreating(false)}
        onCreated={(id) => {
          setCreating(false);
          onOpen(id);
        }}
        onOpenExisting={onOpen}
      />
      {analysis.dialogs}
    </Page>
  );
}
