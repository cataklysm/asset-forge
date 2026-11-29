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

  /** Puts the asset back and returns to the list. */
  async function restore() {
    setBusy(true);
    setError(null);
    try {
      await call('assets:restore', { assetId: asset.id });
      onChanged();
      onBack();
    } catch (caught) {
      setError(describeError(caught));
      setBusy(false);
    }
  }

  /** The purge ended: a gone asset returns to the list, any other outcome shows its line here. */
  function purged(line: string | null) {
    setPurging(false);
    onChanged();
    if (line === null) onBack();
    else setError(line);
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <Breadcrumb listLabel={TRASH_LABEL} current={asset.name} onList={onBack} />
      <div className="flex gap-2">
        <button
          type="button"
          className={BUTTON}
          title={RESTORE_ASSET_TITLE}
          disabled={busy}
          onClick={() => void restore()}
        >
          {RESTORE_LABEL}
        </button>
        <button
          type="button"
          className={BUTTON}
          title={PURGE_ASSET_TITLE}
          disabled={busy}
          onClick={() => setPurging(true)}
        >
          {PURGE_LABEL}
        </button>
      </div>
      {error !== null && (
        <p role="alert" className={ALERT}>
          {error}
        </p>
      )}
      <TrashedAssetFiles asset={asset} onError={setError} />
      <PurgeAssetDialog asset={purging ? asset : null} onFinished={purged} onCancel={() => setPurging(false)} />
    </div>
  );
}
