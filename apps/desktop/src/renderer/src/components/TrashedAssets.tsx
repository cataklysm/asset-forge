import { useEffect, useState } from 'react';
import type { TrashedAsset } from '@assetforge/contracts';
import { call } from '../api';
import { formatDateTime } from '../format';
import { useLoad } from '../hooks/useLoad';
import { useTrashedTable } from '../hooks/useTrashedTable';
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

// The assets in the trash with Restore and Delete permanently.

/** The props of `TrashedAssets`. */
interface Props {
  /** Changes when the list has to be read again from outside (e.g. after Empty trash). */
  reloadToken: number;
  /** Called after a restore or a purge, so the counts can be read again. */
  onChanged(): void;
  /** Opens the read-only view of a trashed asset. */
  onOpen(asset: TrashedAsset): void;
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

/**
 * A table of the trashed assets, newest deletion first, loaded page by page while the table is scrolled.
 *
 * @param props the reload token, the change callback and the opener of a trashed asset
 * @returns the table, or its empty or failed state
 */
export function TrashedAssets({ reloadToken, onChanged, onOpen }: Props) {
  const [purging, setPurging] = useState<TrashedAsset | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The outcome line of a purge that did not finish belongs to the row of its asset.
  const [rowLine, setRowLine] = useState<{ assetId: string; line: string } | null>(null);
  const types = useLoad(readTypeNames, []);
  const table = useTrashedTable<TrashedAsset>('trashed-assets', reloadToken, (offset, limit) =>
    call('assets:listTrashed', { offset, limit }),
  );
  const { list, items, total, failed } = table;

  // A row line belongs to the list as it was read; a new reading drops it.
  useEffect(() => setRowLine(null), [reloadToken]);

  // Puts one asset back; Restore and Delete permanently wait until it is done.
  const restore = (asset: TrashedAsset) => {
    setRowLine(null);
    return runTrashRequest(() => call('assets:restore', { assetId: asset.id }), {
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
        <p className={MUTED}>{TRASH_ASSETS_EMPTY_TEXT}</p>
      </div>
    );
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      {alert}
      <div className="min-h-0 flex-1 overflow-auto" onScroll={table.onScroll}>
        <table aria-label={TRASHED_ASSETS_LABEL} className="w-full text-left text-sm">
          <thead className={MUTED}>
            <tr>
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
            {items.map((asset) => (
              <tr key={asset.id} className="border-t border-line" onDoubleClick={() => onOpen(asset)}>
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
                      disabled={busy}
                      onClick={() => void restore(asset)}
                    >
                      {RESTORE_LABEL}
                    </button>
                    <button
                      type="button"
                      className={BUTTON_INLINE}
                      title={PURGE_ASSET_TITLE}
                      disabled={busy}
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
    </div>
  );
}
