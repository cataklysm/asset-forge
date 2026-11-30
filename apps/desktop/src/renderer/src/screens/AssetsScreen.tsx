import { Package, Plus } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type SetStateAction } from 'react';
import type { AssetSummary } from '@assetforge/contracts';
import { enqueueTitle } from '../analysis';
import { call } from '../api';
import { useAnalysisDialogs } from '../components/AnalysisDialogs';
import { AssetBatchBar } from '../components/AssetBatchBar';
import { CountProgressView } from '../components/CountProgressView';
import { AssetGrid, type AssetViewProps } from '../components/AssetGrid';
import { AssetTable } from '../components/AssetTable';
import { AssetToolbar } from '../components/AssetToolbar';
import { NewAssetDialog } from '../components/NewAssetDialog';
import { Page } from '../components/Page';
import { ListRetry } from '../components/PageFailure';
import { ResultStrip } from '../components/ResultStrip';
import { pagesForRows } from '../gallery';
import { assetListFilters, isFileView, type GalleryFilesState } from '../gallery-file-view';
import { useAssetDelete } from '../hooks/useAssetDelete';
import { useAssetSelection } from '../hooks/useAssetSelection';
import { SEARCH_DEBOUNCE_MS, useDebouncedValue } from '../hooks/useDebouncedValue';
import { useLoad } from '../hooks/useLoad';
import { usePagedList } from '../hooks/usePagedList';
import { useReloadInPlace } from '../hooks/useReloadInPlace';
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
import { PAGE_SIZE } from '../paged-list';
import { failedFirstEntry, isListBusy } from '../paged-view';
import { useTags } from '../tags-context';
import { BUTTON_PRIMARY, MUTED } from '../ui';
import { GalleryFiles, type FileViewAnalysisHandlers } from './GalleryFiles';
import { applyFilterChange, fileViewFiltersOf, galleryTarget } from './gallery-filter-change';

// The asset gallery: filters, a virtualised grid or table with endless paging, and the batch bar of the selection.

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
  /** True while an import runs; deleting assets waits until it ended. */
  busy?: boolean;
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
  const { state, onStateChange, onOpen, files, onFilesChange, busy = false } = props;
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
  const [fileBusy, setFileBusy] = useState(false);
  const assetFilters = assetListFilters(effective);
  // A tag rename changes what the assets carry and what matches: the list is read again in place.
  const { renameToken } = useTags();
  const key = listKey(assetFilters, '');

  // Where the next mounted view starts; read once by each view when it mounts.
  const restore = useRef<ViewRestore>({
    scrollOffset: state.scrollOffset,
    index: state.openedIndex,
    focus: state.openedIndex !== null,
  });
  const position = useRef<{ viewKey: string; get(): ViewPosition } | null>(null);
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
  // Hidden in the file view, the refresh waits until the asset list is shown again.
  useReloadInPlace(renameToken, paged.refresh);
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

  const picks = useAssetSelection({ state, onStateChange, paged, filterKey: key });
  const remove = useAssetDelete({ picks, paged, busy: busy || picks.selecting });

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

  /**
   * Opens an asset; the shell keeps where the gallery was.
   *
   * @param index the asset's list index
   * @param asset the asset
   * @param scrollOffset the gallery's scroll position
   */
  function openAsset(index: number, asset: AssetSummary, scrollOffset: number) {
    opened.current = true;
    onStateChange({ ...state, scrollOffset, openedIndex: index });
    onOpen(asset.id);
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
          onSelectAll: picks.onSelectAll,
          onClear: picks.onClear,
          onDeleteKey: remove.deleteKey,
          onOpen: openAsset,
          onRows,
          onRetry: paged.retry,
          positionRef: position,
        };
  const errors = [types.error, library.error].filter((message): message is string => message !== null);
  const startCreating = () => {
    if (types.error !== null) types.reload();
    setCreating(true);
  };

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
      onSelectAll={fileView ? undefined : picks.onSelectAll}
      selecting={picks.selecting}
      selectionDisabled={remove.deleting || busy}
      selectedCount={fileView ? files.selection.selected.size : picks.selection.selected.size}
      busy={fileView ? fileBusy : isListBusy(paged)}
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
        <button type="button" className={BUTTON_PRIMARY} onClick={startCreating}>
          <Plus size={16} aria-hidden />
          New asset
        </button>
      }
      toolbar={toolbar}
    >
      {fileView ? (
        <GalleryFiles
          filters={filters}
          query={query}
          files={files}
          onFilesChange={onFilesChange}
          onOpen={onOpen}
          onTotal={setFileTotal}
          onBusy={setFileBusy}
          analysis={analysis}
          analysisHandlers={fileViewAnalysis}
        />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          <AssetBatchBar
            assets={[...picks.selection.selected.values()]}
            busy={remove.deleting || busy || picks.selecting}
            onDelete={(assets) => void remove.deleteAssets(assets)}
            onClear={picks.clear}
            onSelectAll={
              picks.selection.selected.size > 0 && total !== null && total > 0 ? picks.onSelectAll : undefined
            }
            selecting={picks.selecting}
          />
          {remove.progress !== null && (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-control border border-accent/25 bg-accent-soft/60 px-4 py-3">
              <span className="text-sm font-medium">Moving assets to trash</span>
              <CountProgressView
                {...remove.progress}
                onCancel={remove.cancel}
                label="Moving assets to trash"
                cancelTitle="Stops after the current batch; remaining assets stay selected"
              />
            </div>
          )}
          {remove.result !== null && (
            <ResultStrip
              title={remove.result.title}
              failures={remove.result.failures}
              onDismiss={remove.dismissResult}
            />
          )}
          {failedPage !== null ? (
            <ListRetry failed={failedPage} onRetry={paged.retry} />
          ) : total === null ? (
            <div className="flex flex-wrap gap-4" aria-hidden="true">
              {Array.from({ length: SKELETON_TILES }, (_, i) => (
                <div key={i} data-skeleton="" className="h-[320px] w-[240px] animate-pulse rounded-tile bg-raised" />
              ))}
            </div>
          ) : viewProps === null ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 rounded-tile border border-dashed border-line bg-surface px-6 py-12 text-center">
              <Package size={32} className="text-muted" aria-hidden />
              <h3 className="text-lg font-semibold">{filtered ? 'No matching assets' : 'No assets'}</h3>
              <p className={`max-w-md text-sm ${MUTED}`}>
                {filtered
                  ? 'Try a different search or clear the filters above.'
                  : 'Create an asset to organise reference images, models and documents in one place.'}
              </p>
              {!filtered && (
                <button type="button" className={BUTTON_PRIMARY} onClick={startCreating}>
                  Create first asset
                </button>
              )}
            </div>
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
