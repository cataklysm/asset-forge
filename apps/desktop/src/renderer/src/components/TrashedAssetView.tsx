import { useRef, useState } from 'react';
import type { FileRecord, TrashedAsset } from '@assetforge/contracts';
import { call, describeError } from '../api';
import { fileMenuItems } from '../file-actions';
import { useFileDialog } from '../hooks/useFileDialog';
import {
  PURGE_ASSET_TITLE,
  PURGE_LABEL,
  RESTORE_ASSET_TITLE,
  RESTORE_LABEL,
  TRASH_EMPTY_TEXT,
  TRASH_LABEL,
} from '../labels';
import { NO_FILE_FILTERS, type AssetView, type FileFilters } from '../list-state';
import { NO_SELECTION, refreshSelected, type FileSelection } from '../selection';
import { useTags } from '../tags-context';
import { ALERT, BUTTON } from '../ui';
import { Breadcrumb } from './Breadcrumb';
import { FileBrowser } from './FileBrowser';
import { FileDetailDialog } from './FileDetailDialog';
import { PurgeAssetDialog } from './PurgeAssetDialog';

// The read-only view of one trashed asset: its files, with Restore and Delete permanently for the asset.

/** The props of `TrashedAssetView`. */
interface Props {
  /** The trashed asset shown. */
  asset: TrashedAsset;
  /** Back to the list of trashed assets. */
  onBack(): void;
  /** Called after a restore or a purge, so the counts can be read again. */
  onChanged(): void;
}

/**
 * The file browser over the files of the trashed asset with its detail dialog; nothing in it can be changed.
 *
 * @param props the asset and the callback that reports an error
 * @returns the browser
 */
function TrashedAssetFiles({ asset, onError }: { asset: TrashedAsset; onError(message: string | null): void }) {
  const [view, setView] = useState<AssetView>('grid');
  const [filters, setFilters] = useState<FileFilters>(NO_FILE_FILTERS);
  const [selection, setSelection] = useState<FileSelection>(NO_SELECTION);
  const containerRef = useRef<HTMLDivElement>(null);
  const detail = useFileDialog(containerRef);
  const { renameToken } = useTags();
  const shown = detail.file;
  return (
    <div ref={containerRef} className="flex min-h-0 flex-1 flex-col">
      <FileBrowser
        scope={{ kind: 'trashedAsset', assetId: asset.id }}
        filters={filters}
        onFiltersChange={setFilters}
        showRoleFilter={false}
        view={view}
        onViewChange={setView}
        selection={selection}
        onSelectionChange={setSelection}
        reloadToken={renameToken}
        onOpen={detail.open}
        menuItems={(file: FileRecord) =>
          fileMenuItems(file, { cover: null, onDetails: () => detail.open(file), onError })
        }
        emptyText={TRASH_EMPTY_TEXT}
        viewer={{
          fileId: shown?.id ?? null,
          onView: (file) => (file === null ? detail.close() : detail.show(file)),
          render: (list) =>
            shown !== null && (
              <FileDetailDialog
                file={shown}
                asset={null}
                actions={{ cover: null, onError }}
                roleControl={null}
                onFileChange={(file) => {
                  detail.update(file);
                  setSelection((current) => refreshSelected(current, [file]));
                }}
                onMeasured={detail.setDimensions}
                list={list}
                onClose={detail.close}
              />
            ),
        }}
      />
    </div>
  );
}

/** What `restoreAsset` reports to. */
interface RestoreReport {
  setBusy(busy: boolean): void;
  setError(message: string | null): void;
  onChanged(): void;
  onBack(): void;
}

/**
 * Puts the asset back and returns to the list.
 *
 * @param assetId the asset
 * @param report where the outcome goes
 */
async function restoreAsset(assetId: string, report: RestoreReport): Promise<void> {
  report.setBusy(true);
  report.setError(null);
  try {
    await call('assets:restore', { assetId });
    report.onChanged();
    report.onBack();
  } catch (caught) {
    report.setError(describeError(caught));
    report.setBusy(false);
  }
}

/**
 * The Restore and Delete permanently buttons of the view.
 *
 * @param props the busy flag and the two callbacks
 * @returns the buttons
 */
function ViewActions({ busy, onRestore, onPurge }: { busy: boolean; onRestore(): void; onPurge(): void }) {
  return (
    <div className="flex gap-2">
      <button type="button" className={BUTTON} title={RESTORE_ASSET_TITLE} disabled={busy} onClick={onRestore}>
        {RESTORE_LABEL}
      </button>
      <button type="button" className={BUTTON} title={PURGE_ASSET_TITLE} disabled={busy} onClick={onPurge}>
        {PURGE_LABEL}
      </button>
    </div>
  );
}

/**
 * A trashed asset with a breadcrumb back to the trash, Restore, Delete permanently and its files.
 *
 * @param props the asset, the way back and the change callback
 * @returns the view
 */
export function TrashedAssetView({ asset, onBack, onChanged }: Props) {
  const [busy, setBusy] = useState(false);
  const [purging, setPurging] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <Breadcrumb listLabel={TRASH_LABEL} current={asset.name} onList={onBack} />
      <ViewActions
        busy={busy}
        onRestore={() => void restoreAsset(asset.id, { setBusy, setError, onChanged, onBack })}
        onPurge={() => setPurging(true)}
      />
      {error !== null && (
        <p role="alert" className={ALERT}>
          {error}
        </p>
      )}
      <TrashedAssetFiles asset={asset} onError={setError} />
      <PurgeAssetDialog
        asset={purging ? asset : null}
        onFinished={(line) => {
          // A gone asset returns to the list; any other outcome shows its line here.
          setPurging(false);
          onChanged();
          if (line === null) onBack();
          else setError(line);
        }}
        onCancel={() => setPurging(false)}
      />
    </div>
  );
}
