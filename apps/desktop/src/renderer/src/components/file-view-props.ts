import type { MutableRefObject } from 'react';
import type { FileRecord } from '@assetforge/contracts';
import type { PagedList } from '../hooks/usePagedList';
import type { ViewHandle, ViewRestore, VisibleRows } from '../hooks/useVirtualRows';
import { clickSelect, NO_SELECTION, toggleSelect, type ItemAt } from '../selection';
import type { BrowserLatest } from './file-browser-state';
import type { FileBrowserProps } from './FileBrowser';
import type { FileViewProps } from './FileTile';

// How the file browser hands its position to the host and builds the props of its grid or table view.

/**
 * Hands the position of the mounted view to the host, when the handle belongs to the current view.
 *
 * @param latest the values of the latest render
 * @param position the handle of the mounted view
 */
export function publishPosition(
  latest: MutableRefObject<BrowserLatest>,
  position: MutableRefObject<ViewHandle | null>,
): void {
  const { props: current, viewKey } = latest.current;
  if (current.positionRef && position.current?.viewKey === viewKey)
    current.positionRef.current = position.current.get();
}

/** What `fileViewProps` builds the view's props from. */
export interface ViewPropsSource {
  props: FileBrowserProps;
  paged: PagedList<FileRecord>;
  total: number;
  viewKey: string;
  restore: ViewRestore;
  showRole: boolean;
  showOrigin: boolean;
  itemAt: ItemAt;
  onRows(visible: VisibleRows): void;
  onSelectAll(): void;
  onOpen(file: FileRecord): void;
  /** Opens a file's asset; absent where the list shows no asset link. */
  onOpenAsset?(file: FileRecord, index: number): void;
  position: MutableRefObject<ViewHandle | null>;
}

/**
 * The props of the grid or the table view.
 *
 * @param source the browser's props, the displayed list and the handlers
 * @returns the view's props
 */
export function fileViewProps(source: ViewPropsSource): FileViewProps {
  const { props, paged, itemAt } = source;
  const { selection } = props;
  return {
    viewKey: source.viewKey,
    paged: paged.state,
    total: source.total,
    restore: source.restore,
    showRole: source.showRole,
    showOrigin: source.showOrigin,
    coverFileId: props.coverFileId ?? null,
    selected: selection.selected,
    onClickItem: (index, modifiers) => props.onSelectionChange(clickSelect(selection, index, itemAt, modifiers)),
    onToggle: (index) => props.onSelectionChange(toggleSelect(selection, index, itemAt)),
    onSelectAll: source.onSelectAll,
    onClear: () => {
      if (selection.selected.size === 0 && selection.anchor === null) return false;
      props.onSelectionChange(NO_SELECTION);
      return true;
    },
    onOpen: source.onOpen,
    ...(source.onOpenAsset === undefined ? {} : { onOpenAsset: source.onOpenAsset }),
    menuItems: props.menuItems,
    onRows: source.onRows,
    onRetry: paged.retry,
    positionRef: source.position,
    onDeleteKey: props.onDeleteKey,
  };
}
