import { useState, type UIEvent } from 'react';
import type { TrashedAsset } from '@assetforge/contracts';
import { call, describeError } from '../api';
import { formatDateTime } from '../format';
import { useLoad } from '../hooks/useLoad';
import { usePagedList } from '../hooks/usePagedList';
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
import { PAGE_SIZE } from '../paged-list';
import { failedFirstEntry } from '../paged-view';
import { ALERT, BUTTON_INLINE, MUTED } from '../ui';
import { CoverImage } from './CoverImage';
import { Link } from './Link';
import { ListRetry } from './PageFailure';
import { PurgeAssetDialog } from './PurgeAssetDialog';

// The assets in the trash with Restore and Delete permanently.

/** The distance from the bottom of the table in pixels at which the next page is asked for. */
const NEAR_BOTTOM_PX = 200;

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
 * The pages to keep loaded for a number of wanted pages.
 *
 * @param pages how many pages from the start are wanted
 * @returns the page numbers
 */
function firstPages(pages: number): number[] {
  return Array.from({ length: pages }, (_, index) => index);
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

/** Where `restoreTrashedAsset` reports to. */
interface RestoreReport {
  setBusy(busy: boolean): void;
  setError(message: string | null): void;
  finish(): void;
}

/**
 * Puts one trashed asset back; `finish` runs after it, whatever the outcome.
 *
 * @param assetId the asset
 * @param report where the state goes
 */
async function restoreTrashedAsset(assetId: string, report: RestoreReport): Promise<void> {
  report.setBusy(true);
  report.setError(null);
  try {
    await call('assets:restore', { assetId });
  } catch (caught) {
    report.setError(describeError(caught));
  } finally {
    report.setBusy(false);
    report.finish();
  }
}

/**
 * A table of the trashed assets, newest deletion first, loaded page by page while the table is scrolled.
 *
 * @param props the reload token, the change callback and the opener of a trashed asset
 * @returns the table, or its empty or failed state
 */
export function TrashedAssets({ reloadToken, onChanged, onOpen }: Props) {
  const [pages, setPages] = useState(1);
  const [purging, setPurging] = useState<TrashedAsset | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const types = useLoad(readTypeNames, []);
  const list = usePagedList<TrashedAsset>(
    `trashed-assets:${reloadToken}`,
    (offset, limit) => call('assets:listTrashed', { offset, limit }),
    firstPages(pages),
  );
  const total = list.state.total;
  const items = firstPages(pages).flatMap((page) => {
    const entry = list.state.pages.get(page);
    return entry?.status === 'loaded' ? entry.items : [];
  });
  const failed = failedFirstEntry(list.state);

  // Asks for the next page when the table is scrolled close to its end.
  const onScroll = (event: UIEvent<HTMLDivElement>) => {
    const element = event.currentTarget;
    const nearBottom = element.scrollHeight - element.scrollTop - element.clientHeight < NEAR_BOTTOM_PX;
    if (nearBottom && total !== null && pages * PAGE_SIZE < total) setPages((count) => count + 1);
  };

  // Puts one asset back; Restore and Delete permanently wait until it is done.
  const restore = (asset: TrashedAsset) =>
    restoreTrashedAsset(asset.id, {
      setBusy,
      setError,
      finish: () => {
        list.refresh();
        onChanged();
      },
    });

  // Ends the confirmation once the purge answered; its line, if any, shows above the list.
  const purged = (line: string | null) => {
    setPurging(null);
    setError(line);
    list.refresh();
    onChanged();
  };

  if (failed !== null) return <ListRetry failed={failed} onRetry={list.retry} />;
  if (total === 0) return <p className={MUTED}>{TRASH_ASSETS_EMPTY_TEXT}</p>;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      {error !== null && (
        <p role="alert" className={ALERT}>
          {error}
        </p>
      )}
      <div className="min-h-0 flex-1 overflow-auto" onScroll={onScroll}>
        <table aria-label={TRASHED_ASSETS_LABEL} className="w-full text-left text-sm">
          <thead className={MUTED}>
            <tr>
              <th className="p-2 font-normal">{TRASHED_COVER_COLUMN}</th>
              <th className="p-2 font-normal">{TRASHED_NAME_COLUMN}</th>
              <th className="p-2 font-normal">{TRASHED_TYPE_COLUMN}</th>
              <th className="p-2 font-normal">{TRASHED_FILES_COLUMN}</th>
              <th className="p-2 font-normal">{TRASHED_DELETED_COLUMN}</th>
              <th className="p-2 font-normal">{TRASHED_ACTIONS_COLUMN}</th>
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
                </td>
                <td className="p-2">{types.data?.get(asset.typeId) ?? '–'}</td>
                <td className="p-2 tabular-nums">{asset.fileCount}</td>
                <td className="p-2">{formatDateTime(asset.deletedAt)}</td>
                <td className="p-2">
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
