import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MutableRefObject,
  type ReactNode,
  type SetStateAction,
} from 'react';
import type { FileAssetFilter, FileListFilter, FileRecord, FileScope } from '@assetforge/contracts';
import { call } from '../api';
import { pagesForRows } from '../gallery';
import { useBrowserSelection } from '../hooks/useBrowserSelection';
import { SEARCH_DEBOUNCE_MS, useDebouncedValue } from '../hooks/useDebouncedValue';
import { useFileListChanges } from '../hooks/useFileListChanges';
import { useViewerSync, useViewerTracking } from '../hooks/useFileViewer';
import { usePagedList } from '../hooks/usePagedList';
import { useReloadInPlace } from '../hooks/useReloadInPlace';
import type { ViewHandle, ViewPosition, ViewRestore, VisibleRows } from '../hooks/useVirtualRows';
import { hasFilters, listKey, NO_FILE_FILTERS, toFileQuery, type AssetView, type FileFilters } from '../list-state';
import { PAGE_SIZE, slotAt, type Slot } from '../paged-list';
import { failedFirstEntry, isListBusy } from '../paged-view';
import type { FileSelection, ItemAt } from '../selection';
import { useRestoreRules } from './file-browser-restore';
import { nextRows, TOP, viewerPages, type BrowserLatest, type KeyedRows } from './file-browser-state';
import { fileViewProps, publishPosition } from './file-view-props';
import { FileBrowserToolbar } from './FileBrowserToolbar';
import { captionListRequest, captionTargetFilter, type CaptionFilterValue } from './CaptionFilter';
import { FileListBody } from './FileListBody';
import type { MenuItem } from './Menu';
import { BUTTON } from '../ui';
import { CheckCheck } from 'lucide-react';

// The file list of the asset Files tab, the inbox, the trash and the gallery's file view.

/** What the host of a file browser gives it. */
export interface FileBrowserProps {
  /** Optional asset-local file set, intersected with every other criterion and analysis target. */
  fileSetId?: string;
  /** The files listed: an asset's, the inbox or the trash. */
  scope: FileScope;
  /** The filters as the host keeps them. */
  filters: FileFilters;
  /** Receives changed filters. */
  onFiltersChange(filters: FileFilters): void;
  /** The Role filter: asset files yes, inbox no. */
  showRoleFilter: boolean;
  /** Grid or table. */
  view: AssetView;
  /** Receives another view. */
  onViewChange(view: AssetView): void;
  /** Where the first mounted view starts; read once on mount. */
  restore?: ViewRestore;
  /** Receives the current position (on row changes, before opening a file and on unmount). */
  positionRef?: MutableRefObject<ViewPosition | null>;
  /** The selected files as the host keeps them. */
  selection: FileSelection;
  /** Receives a changed selection, or a function of the current one (a state setter takes both). */
  onSelectionChange(change: SetStateAction<FileSelection>): void;
  /**
   * Bump after a mutation to read the shown pages again in place: the list stays mounted with its position, focus
   * and records until the answers arrive. Background changes (jobs) never go through it: the list follows the
   * change feed in place.
   */
  reloadToken: number;
  /** Shows the "Cover" badge on this file. */
  coverFileId?: string | null;
  /** Enter, double click, the magnifier and the host's "Details" menu item. */
  onOpen(file: FileRecord): void;
  /** The tile "…" menu; no menu without items. */
  menuItems(file: FileRecord): MenuItem[];
  /** The Delete key on a focused file (never from an input or an inner control). */
  onDeleteKey?(): void;
  /** Prevents expanding a selection while the host is changing files. */
  selectionDisabled?: boolean;
  /** Shown when the unfiltered list is empty ("No files" / "Inbox is empty"). */
  emptyText: string;
  /** Shown below `emptyText` (e.g. the inbox's "Import files"). */
  emptyAction?: ReactNode;
  /** Receives the number of listed files; null while unknown. */
  onTotal?(total: number | null): void;
  /** Receives whether the list loads in the background, for a host that shows the filters in its own bar. */
  onBusy?(busy: boolean): void;
  /**
   * The proposal filter and "Analyse all" in the toolbar. `onAnalyseAll` receives the filter the
   * list shows; `blocked` disables it with that tooltip (e.g. the provider is not configured).
   */
  analysis?: {
    /** Starts the analysis for the shown filter. */
    onAnalyseAll(filter: FileListFilter): void;
    /** Starts the captions for the shown filter; absent offers no "Caption all". */
    onCaptionAll?(filter: FileListFilter): void;
    /** Why "Analyse all" is disabled; null when it is not. */
    blocked: string | null;
  };
  /** The host's file detail dialog, which browses this list. */
  viewer?: {
    /** The file the host's dialog shows; null when closed. */
    fileId: string | null;
    /** The dialog must show this file now; null closes it. */
    onView(file: FileRecord | null): void;
    /** Renders the dialog over this list. */
    render(list: ViewerList): ReactNode;
  };
  /**
   * The gallery's file view: files of every asset, narrowed by the asset filters, each with its asset's name as a
   * link. The host shows the filters in its own bar, so the browser shows none; the proposal and Caption filters
   * apply.
   */
  acrossAssets?: {
    /** The filters on the files' assets. */
    assetFilter: FileAssetFilter;
    /** Opens a file's asset; the position is handed to `positionRef` first. */
    onOpenAsset(file: FileRecord, index: number): void;
  };
}

/** The displayed list as the viewer sees it. */
export interface ViewerList {
  /** The number of listed files. */
  total: number;
  /** Position of the viewed file in the list. */
  index: number;
  /** What the list holds at an index. */
  slot(index: number): Slot<FileRecord>;
  /** Shows the file at `index`: loads its page when needed, then calls `onView(file)`. Clamped to 0 … total − 1; the latest call wins. */
  show(index: number): void;
  /** Keeps the pages of this index range loaded (film strip). */
  want(first: number, last: number): void;
}

/**
 * A paginated, virtualised list of files as tiles or a table, with its filters, endless
 * scrolling and multi-select (see `selection.ts`). Mounted by the asset Files tab, the inbox and
 * the trash, which shows the deletion date and the origin and never the role filter.
 *
 * @param props the scope, the filters, the selection and the host's handlers
 * @returns the filter bar, the list and the host's viewer
 */
export function FileBrowser(props: FileBrowserProps) {
  const { scope, filters, onFiltersChange, view, onViewChange, selection, reloadToken } = props;
  const across = props.acrossAssets;
  const showRole = scope.kind === 'asset' || across !== undefined;
  const showOrigin = scope.kind === 'trash';
  // The trash has no roles.
  const showRoleFilter = props.showRoleFilter && !showOrigin;

  // Only the text is debounced, trimmed before it enters the key; the role is ignored while hidden.
  const query = useDebouncedValue(filters.query.trim(), SEARCH_DEBOUNCE_MS);
  const effective: FileFilters = { ...filters, query, role: showRoleFilter ? filters.role : '' };
  // The proposal and Caption filters apply only where the host offers the analysis or across assets; both are kept
  // with the filters and enter the key below, never `toFileQuery`.
  const analysable = props.analysis !== undefined || across !== undefined;
  const withProposals = analysable && filters.proposals === true;
  const caption: CaptionFilterValue = analysable ? (filters.caption ?? '') : '';
  const assetFilter = across?.assetFilter ?? null;
  const { proposals: _proposals, caption: _caption, ...shared } = effective;
  const scopeText = JSON.stringify([scope, withProposals, caption, assetFilter, props.fileSetId]);
  const filterKey = listKey(shared, scopeText);
  const key = filterKey;
  const filtered = hasFilters(shared) || withProposals || caption !== '';
  // The target of "Analyse all" and "Caption all": the shown filter without the list-only proposal filters.
  const setFilterRequest = props.fileSetId === undefined ? {} : { fileSetId: props.fileSetId };
  const target = () => ({ ...toFileQuery(scope, effective), ...captionTargetFilter(caption), ...setFilterRequest });

  const containerRef = useRef<HTMLDivElement>(null);
  const restore = useRef<ViewRestore>(props.restore ?? TOP);
  const position = useRef<ViewHandle | null>(null);
  const [rows, setRows] = useState<KeyedRows | null>(null);

  // The list's request without paging; also the base of a read of chosen ids.
  const listRequest = {
    ...setFilterRequest,
    ...toFileQuery(scope, effective),
    ...(withProposals ? { hasProposal: true } : {}),
    ...captionListRequest(caption),
    ...(assetFilter === null ? {} : { asset: assetFilter }),
  };
  const fetchPage = useCallback(
    (offset: number, limit: number) => call('files:list', { limit, offset, ...listRequest }),
    // `key` encodes the scope and every filter value used above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key],
  );

  const bootPage = Math.floor((restore.current.index ?? 0) / PAGE_SIZE);
  const [wanted, setWanted] = useState<readonly number[]>([bootPage]);
  const paged = usePagedList<FileRecord>(key, fetchPage, wanted);
  const total = paged.state.total;
  // Keyed by the displayed list: while a new key loads, the old view stays mounted where it was.
  const viewKey = `${paged.state.key}|${view}`;

  // Other filters start at the top, another view at the first item shown.
  useRestoreRules({ restore, position, filterKey, listKey: paged.state.key, view, reloadToken });
  useReloadInPlace(reloadToken, paged.refresh);

  const viewedId = props.viewer?.fileId ?? null;
  const tracking = useViewerTracking(paged.state, viewedId);
  const rowPages =
    total !== null && rows !== null && rows.viewKey === viewKey
      ? pagesForRows(rows.firstRow, rows.lastRow, rows.columns, total)
      : [];
  const nextWanted =
    total === null ? [bootPage] : [...new Set([...viewerPages(total, { viewedId, ...tracking }), ...rowPages])];
  if (nextWanted.join(',') !== wanted.join(',')) setWanted(nextWanted);

  const latest = useRef<BrowserLatest>({ props, viewKey, paged, key, listRequest });
  latest.current = { props, viewKey, paged, key, listRequest };

  useFileListChanges(scope, latest);
  const viewerList = useViewerSync({
    tracking,
    latest,
    position,
    viewedId,
    state: paged.state,
    pending: paged.pending,
  });

  useEffect(() => () => publishPosition(latest, position), []);

  useEffect(() => {
    latest.current.props.onTotal?.(total);
  }, [total]);

  const busy = isListBusy(paged);
  useEffect(() => {
    latest.current.props.onBusy?.(busy);
  }, [busy]);

  const selectAllLater = useBrowserSelection(latest, filterKey, paged.state);

  const itemAt: ItemAt = (index) => {
    const slot = slotAt(paged.state, index);
    return slot.kind === 'loaded' ? slot.item : null;
  };

  function setFilter(change: Partial<FileFilters>) {
    restore.current = TOP;
    onFiltersChange({ ...filters, ...change });
  }

  function switchView(next: AssetView) {
    if (next !== view) onViewChange(next);
  }

  const onRows = useCallback(
    (visible: VisibleRows) => {
      setRows((previous) => nextRows(previous, visible, viewKey));
      publishPosition(latest, position);
    },
    [viewKey],
  );

  const failedPage = failedFirstEntry(paged.state);
  const viewProps =
    total === null || total === 0
      ? null
      : fileViewProps({
          props,
          paged,
          total,
          viewKey,
          restore: restore.current,
          showRole,
          showOrigin,
          itemAt,
          onRows,
          onSelectAll: () => {
            if (!props.selectionDisabled) selectAllLater.selectAll();
          },
          onOpen: (file) => {
            publishPosition(latest, position);
            props.onOpen(file);
          },
          ...(across === undefined
            ? {}
            : {
                onOpenAsset: (file: FileRecord, index: number) => {
                  publishPosition(latest, position);
                  across.onOpenAsset(file, index);
                },
              }),
          position,
        });

  return (
    <>
      <div ref={containerRef} className="flex min-h-0 flex-1 flex-col gap-3">
        {across === undefined && (
          <FileBrowserToolbar
            total={total}
            busy={busy}
            filters={filters}
            showRoleFilter={showRoleFilter}
            view={view}
            canClear={hasFilters({ ...shared, query: filters.query }) || withProposals || caption !== ''}
            onClear={() => setFilter({ ...NO_FILE_FILTERS, proposals: false, caption: '' })}
            onFilter={setFilter}
            onSwitchView={switchView}
            onSelectAll={selectAllLater.selectAll}
            selecting={selectAllLater.selecting}
            selectionDisabled={props.selectionDisabled}
            selectedCount={selection.selected.size}
            analysis={
              props.analysis === undefined
                ? undefined
                : {
                    proposals: withProposals,
                    onToggleProposals: () => setFilter({ proposals: !withProposals }),
                    caption,
                    onCaption: (value) => setFilter({ caption: value }),
                    blocked: props.analysis.blocked,
                    onAnalyseAll: () => props.analysis?.onAnalyseAll(target()),
                    ...(props.analysis.onCaptionAll === undefined
                      ? {}
                      : { onCaptionAll: () => props.analysis?.onCaptionAll?.(target()) }),
                  }
            }
          />
        )}
        {across !== undefined && total !== null && total > 0 && (
          <div>
            <button
              type="button"
              className={BUTTON}
              disabled={props.selectionDisabled || selectAllLater.selecting || busy}
              onClick={selectAllLater.selectAll}
            >
              <CheckCheck size={15} aria-hidden />
              {selectAllLater.selecting ? 'Selecting…' : 'Select all'}
            </button>
          </div>
        )}
        <FileListBody
          failedPage={failedPage}
          total={total}
          viewProps={viewProps}
          filtered={filtered}
          emptyText={props.emptyText}
          emptyAction={props.emptyAction}
          view={view}
          onRetry={paged.retry}
        />
      </div>
      {/* Modal, so its place does not matter; outside the list, focus in it never counts as focus in the list. */}
      {viewerList !== null && props.viewer?.render(viewerList)}
    </>
  );
}
