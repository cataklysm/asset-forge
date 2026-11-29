import { useEffect, useState } from 'react';
import type { TrashedAsset } from '@assetforge/contracts';
import { call } from '../api';
import { formatDateTime } from '../format';
import { useLoad } from '../hooks/useLoad';
import { useTrashedTable } from '../hooks/useTrashedTable';
import { useTrashBatch } from '../hooks/useTrashBatch';
import { useAssetOperation } from '../hooks/useAssetOperation';
import {
  PURGE_ASSET_TITLE,
  PURGE_LABEL,
  RESTORE_ASSET_TITLE,
  RESTORE_LABEL,
  TRASHED_ACTIONS_COLUMN,
  TRASHED_ASSETS_LABEL,
  TRASHED_COVER_COLUMN,
  TRASHED_DELETED_COLUMN,
  TRASHED_FILES_COLUMN,
  TRASHED_NAME_COLUMN,
  TRASHED_TYPE_COLUMN,
  TRASH_ASSETS_EMPTY_TEXT,
} from '../labels';
import { runTrashRequest } from '../trash-request';
import { ALERT, BUTTON_INLINE, MUTED } from '../ui';
import { CoverImage } from './CoverImage';
import { Link } from './Link';
import { ListRetry } from './PageFailure';
import { PurgeAssetDialog } from './PurgeAssetDialog';
import { Spinner } from './Spinner';
import { TrashBatchBar } from './TrashBatchBar';
import { ConfirmDialog } from './ConfirmDialog';
import { ResultStrip } from './ResultStrip';

// The assets in the trash with Restore and Delete permanently.

/** The props of `TrashedAssets`. */
interface Props {
  /** Changes when the list has to be read again from outside (e.g. after Empty trash). */
  reloadToken: number;
  /** Called after a restore or a purge, so the counts can be read again. */
  onChanged(): void;
  /** Opens the read-only view of a trashed asset. */
  onOpen(asset: TrashedAsset): void;
  /** Disables changes while another trash operation runs. */
  disabled?: boolean;
  /** Publishes whether this table is changing records. */
  onBusyChange?(busy: boolean): void;
}

/**
 * Reads the names of the asset types.
 *
 * @returns a map from type id to name
 */
async function readTypeNames(): Promise<Map<string, string>> {
  const types = await call('assetTypes:list', {});
  return new Map(types.map((type) => [type.id, type.name]));
}

/** Restores one asset selected in the trash. @param asset the selected asset */
async function restoreTrashedAsset(asset: TrashedAsset): Promise<void> {
  await call('assets:restore', { assetId: asset.id });
}

/** Purges one selected asset, keeping an unfinished asset available for retry. @param asset the selected asset */
async function purgeTrashedAsset(asset: TrashedAsset): Promise<void> {
  const result = await call('assets:purge', { assetId: asset.id });
  if (!result.purged)
    throw new Error(result.cancelled ? 'Cancelled' : `${result.failed} files could not be deleted. Retry this asset.`);
}

/**
 * A table of the trashed assets, newest deletion first, loaded page by page while the table is scrolled.
 *
 * @param props the reload token, the change callback and the opener of a trashed asset
 * @returns the table, or its empty or failed state
 */
export function TrashedAssets({ reloadToken, onChanged, onOpen, disabled = false, onBusyChange }: Props) {
  const [purging, setPurging] = useState<TrashedAsset | null>(null);
  const [busy, setBusy] = useState(false);
  const [purgeSelection, setPurgeSelection] = useState<TrashedAsset[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The outcome line of a purge that did not finish belongs to the row of its asset.
  const [rowLine, setRowLine] = useState<{ assetId: string; line: string } | null>(null);
  const types = useLoad(readTypeNames, []);
  const table = useTrashedTable<TrashedAsset>('trashed-assets', reloadToken, (offset, limit) =>
    call('assets:listTrashed', { offset, limit }),
  );
  const { list, items, total, failed } = table;
  const batch = useTrashBatch(table, 'assets', onChanged);
  const operation = useAssetOperation(batch.progress !== null);
  const blocked = disabled || busy || batch.busy;
  useEffect(() => {
    onBusyChange?.(busy || batch.busy);
    return () => onBusyChange?.(false);
  }, [onBusyChange, busy, batch.busy]);
  const askSelection = () => {
    if (!blocked && batch.selection.selected.size > 0) setPurgeSelection([...batch.selection.selected.values()]);
  };
  const restoreSelection = () => batch.run([...batch.selection.selected.values()], 'restored', restoreTrashedAsset);
  const purgeSelected = () => {
    const targets = purgeSelection;
    setPurgeSelection(null);
    if (targets === null) return;
    void batch.run(targets, 'deleted', purgeTrashedAsset);
  };

  // A row line belongs to the list as it was read; a new reading drops it.
  useEffect(() => setRowLine(null), [reloadToken]);

  // Puts one asset back; Restore and Delete permanently wait until it is done.
  const restore = (asset: TrashedAsset) => {
    setRowLine(null);
    return runTrashRequest(() => restoreTrashedAsset(asset).then(() => batch.drop([asset.id])), {
      setBusy,
      setError,
      finish: () => {
        list.refresh();
        onChanged();
      },
    });
  };

  // Ends the confirmation once the purge answered; its line, if any, shows on the row of the asset.
  const purged = (line: string | null) => {
    if (purging !== null && line === null) batch.drop([purging.id]);
    setRowLine(purging !== null && line !== null ? { assetId: purging.id, line } : null);
    setPurging(null);
    list.refresh();
    onChanged();
  };

  if (failed !== null) return <ListRetry failed={failed} onRetry={list.retry} />;
  const alert = error !== null && (
    <p role="alert" className={ALERT}>
      {error}
    </p>
  );
  // The message of a failed Restore stays visible even when the last asset is gone from the list.
  if (total === 0) {
    return (
      <div className="flex flex-col gap-3">
        {alert}
        {batch.result !== null && <ResultStrip {...batch.result} onDismiss={batch.dismissResult} />}
        <p className={MUTED}>{TRASH_ASSETS_EMPTY_TEXT}</p>
      </div>
    );
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3" onKeyDown={(event) => batch.onKeyDown(event, askSelection)}>
      {alert}
      {batch.result !== null && <ResultStrip {...batch.result} onDismiss={batch.dismissResult} />}
      <TrashBatchBar
        count={batch.selection.selected.size}
        noun="assets"
        busy={blocked}
        selecting={batch.selecting}
        progress={batch.progress}
        onSelectAll={() => void batch.selectAll()}
        onClear={batch.clear}
        onRestore={() => void restoreSelection()}
        onPurge={askSelection}
        onCancel={() => {
          batch.cancel();
          operation.cancel();
        }}
      />
      {operation.progress !== null && (
        <p className="-mt-3 text-sm tabular-nums text-muted">
          Current asset: {operation.progress.done} of {operation.progress.total} files processed
        </p>
      )}
      <div className="min-h-0 flex-1 overflow-auto" onScroll={table.onScroll}>
        <table aria-label={TRASHED_ASSETS_LABEL} className="w-full text-left text-sm">
          <thead className={MUTED}>
            <tr>
              <th className="w-10 p-2 font-normal">
                <input
                  type="checkbox"
                  aria-label="Select all assets"
                  checked={total !== null && total > 0 && batch.selection.selected.size === total}
                  disabled={blocked || total === null}
                  onChange={(event) => (event.target.checked ? void batch.selectAll() : batch.clear())}
                  className="accent-accent"
                />
              </th>
              <th className="p-2 font-normal">{TRASHED_COVER_COLUMN}</th>
              <th className="p-2 font-normal">{TRASHED_NAME_COLUMN}</th>
              <th className="p-2 font-normal">{TRASHED_TYPE_COLUMN}</th>
              <th className="p-2 font-normal">{TRASHED_FILES_COLUMN}</th>
              <th className="p-2 font-normal">{TRASHED_DELETED_COLUMN}</th>
              <th className="p-2 font-normal">
                <span className="flex items-center gap-2">
                  {TRASHED_ACTIONS_COLUMN}
                  <Spinner busy={table.busy} />
                </span>
              </th>
            </tr>
          </thead>
          <tbody>
            {items.map((asset, index) => (
              <tr
                key={asset.id}
                aria-selected={batch.selection.selected.has(asset.id)}
                className={`border-t border-line ${batch.selection.selected.has(asset.id) ? 'bg-accent-soft/60' : 'hover:bg-raised/50'}`}
                onDoubleClick={() => !blocked && onOpen(asset)}
              >
                <td className="p-2" onDoubleClick={(event) => event.stopPropagation()}>
                  <input
                    type="checkbox"
                    aria-label={`Select ${asset.name}`}
                    checked={batch.selection.selected.has(asset.id)}
                    disabled={blocked}
                    onClick={(event) => batch.toggle(index, event.shiftKey)}
                    onChange={() => {}}
                    className="accent-accent"
                  />
                </td>
                <td className="p-2">
                  <CoverImage fileId={asset.coverFileId} size="thumb" fallback="–" className="h-12 w-12" />
                </td>
                <td className="p-2">
                  <Link onFollow={() => onOpen(asset)}>{asset.name}</Link>
                  {rowLine?.assetId === asset.id && (
                    <p role="alert" className={ALERT}>
                      {rowLine.line}
                    </p>
                  )}
                </td>
                <td className="p-2">{types.data?.get(asset.typeId) ?? '–'}</td>
                <td className="p-2 tabular-nums">{asset.fileCount}</td>
                <td className="p-2">{formatDateTime(asset.deletedAt)}</td>
                <td className="p-2" onDoubleClick={(event) => event.stopPropagation()}>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      className={BUTTON_INLINE}
                      title={RESTORE_ASSET_TITLE}
                      disabled={blocked}
                      onClick={() => void restore(asset)}
                    >
                      {RESTORE_LABEL}
                    </button>
                    <button
                      type="button"
                      className={BUTTON_INLINE}
                      title={PURGE_ASSET_TITLE}
                      disabled={blocked}
                      onClick={() => setPurging(asset)}
                    >
                      {PURGE_LABEL}
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <PurgeAssetDialog asset={purging} onFinished={purged} onCancel={() => setPurging(null)} />
      <ConfirmDialog
        open={purgeSelection !== null}
        title={`Delete ${purgeSelection?.length ?? 0} assets permanently?`}
        description={`This removes the selected assets and their ${purgeSelection?.reduce((sum, asset) => sum + asset.fileCount, 0) ?? 0} files from disk. This cannot be undone.`}
        confirmLabel="Delete permanently"
        busy={false}
        onConfirm={() => void purgeSelected()}
        onCancel={() => setPurgeSelection(null)}
      />
    </div>
  );
}
