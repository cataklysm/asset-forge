import { useRef, useState } from 'react';
import type { FileRecord, TrainingSetDetail } from '@assetforge/contracts';
import { call, describeError } from '../api';
import { fileMenuItems } from '../file-actions';
import { useFileDialog } from '../hooks/useFileDialog';
import { useLoad } from '../hooks/useLoad';
import { DELETE_LABEL } from '../labels';
import {
  DELETE_TRAINING_SET_QUESTION,
  DELETE_TRAINING_SET_TITLE,
  EXPORT_LABEL,
  EXPORT_PROGRESS_LABEL,
  EXPORT_TRAINING_SET_TITLE_TOOLTIP,
  NO_TRAINING_SET_FILES_TEXT,
  REMOVE_FROM_SET_LABEL,
  REMOVE_FROM_SET_TITLE,
  setCountsText,
  TRAINING_SET_DESCRIPTION_LABEL,
  TRAINING_SET_NAME_LABEL,
  TRAINING_SETS_LABEL,
} from '../labels/training-sets';
import { NO_FILE_FILTERS, type AssetView, type FileFilters } from '../list-state';
import { dropSelected, NO_SELECTION, refreshSelected, type FileSelection } from '../selection';
import { useTags } from '../tags-context';
import { useTrainingSetExport } from '../use-training-set-export';
import { ALERT, BUTTON, MUTED } from '../ui';
import { Breadcrumb } from './Breadcrumb';
import { CommitInput } from './CommitInput';
import { ConfirmDialog } from './ConfirmDialog';
import { CountProgressView } from './CountProgressView';
import { ExportTrainingSetDialog } from './ExportTrainingSetDialog';
import { FileBrowser } from './FileBrowser';
import { FileDetailDialog } from './FileDetailDialog';
import { SelectionBar } from './SelectionBar';

// One training set: its name and description, its members and the export.

/** The props of `TrainingSetView`. */
interface Props {
  /** The set shown. */
  setId: string;
  /** Back to the list; also called when the set is gone. */
  onBack(): void;
}

/** What the members part of the view reports to the view. */
interface MembersProps {
  setId: string;
  /** Raised after the members changed, so the counts are read again. */
  onChanged(): void;
  onError(message: string | null): void;
}

/**
 * The file browser over the members of the set with its detail dialog, and the selection bar with Remove from set.
 *
 * @param props the set and the callbacks
 * @returns the members
 */
function TrainingSetMembers({ setId, onChanged, onError }: MembersProps) {
  const [view, setView] = useState<AssetView>('grid');
  const [filters, setFilters] = useState<FileFilters>(NO_FILE_FILTERS);
  const [selection, setSelection] = useState<FileSelection>(NO_SELECTION);
  const [reloadToken, setReloadToken] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const detail = useFileDialog(containerRef);
  const { renameToken } = useTags();
  const shown = detail.file;

  async function removeSelected() {
    const fileIds = [...selection.selected.keys()];
    if (fileIds.length === 0) return;
    onError(null);
    try {
      await call('trainingSets:removeFiles', { setId, fileIds });
      setSelection((current) => dropSelected(current, fileIds));
      setReloadToken((token) => token + 1);
      onChanged();
    } catch (failure) {
      onError(describeError(failure));
    }
  }

  return (
    <div ref={containerRef} className="flex min-h-0 flex-1 flex-col gap-3">
      <SelectionBar count={selection.selected.size} onClear={() => setSelection(NO_SELECTION)}>
        <button type="button" className={BUTTON} title={REMOVE_FROM_SET_TITLE} onClick={() => void removeSelected()}>
          {REMOVE_FROM_SET_LABEL}
        </button>
      </SelectionBar>
      <FileBrowser
        scope={{ kind: 'trainingSet', setId }}
        filters={filters}
        onFiltersChange={setFilters}
        showRoleFilter={false}
        view={view}
        onViewChange={setView}
        selection={selection}
        onSelectionChange={setSelection}
        reloadToken={renameToken + reloadToken}
        onOpen={detail.open}
        menuItems={(file: FileRecord) =>
          fileMenuItems(file, { cover: null, onDetails: () => detail.open(file), onError })
        }
        emptyText={NO_TRAINING_SET_FILES_TEXT}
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

/** The props of the header. */
interface HeaderProps {
  detail: TrainingSetDetail;
  /** Whether an export of this set runs. */
  exporting: boolean;
  onSaved(): void;
  onError(message: string | null): void;
  onExport(): void;
  onDelete(): void;
}

/**
 * The name and description fields, the counts, Export and Delete.
 *
 * @param props the set and the callbacks
 * @returns the header
 */
function TrainingSetHeader({ detail, exporting, onSaved, onError, onExport, onDelete }: HeaderProps) {
  const save = (field: 'name' | 'description') => async (value: string) => {
    onError(null);
    try {
      await call('trainingSets:update', { setId: detail.id, [field]: value });
      onSaved();
    } catch (failure) {
      onError(describeError(failure));
      return false;
    }
  };
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <CommitInput
            variant="inline"
            label={TRAINING_SET_NAME_LABEL}
            maxLength={500}
            className="text-lg font-semibold"
            value={detail.name}
            onCommit={save('name')}
          />
          <CommitInput
            variant="inline"
            multiline
            label={TRAINING_SET_DESCRIPTION_LABEL}
            placeholder={TRAINING_SET_DESCRIPTION_LABEL}
            maxLength={5000}
            value={detail.description}
            onCommit={save('description')}
          />
        </div>
        <div className="flex shrink-0 gap-2">
          <button
            type="button"
            className={BUTTON}
            title={EXPORT_TRAINING_SET_TITLE_TOOLTIP}
            disabled={exporting}
            onClick={onExport}
          >
            {EXPORT_LABEL}
          </button>
          <button type="button" className={BUTTON} title={DELETE_TRAINING_SET_TITLE} onClick={onDelete}>
            {DELETE_LABEL}
          </button>
        </div>
      </div>
      <p className={`text-sm tabular-nums ${MUTED}`}>{setCountsText(detail)}</p>
    </div>
  );
}

/**
 * One training set with a breadcrumb back to the list, its members and the export.
 *
 * @param props the set and the way back
 * @returns the view
 */
export function TrainingSetView({ setId, onBack }: Props) {
  const [error, setError] = useState<string | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const loaded = useLoad(() => call('trainingSets:get', { setId }), [setId]);
  const progress = useTrainingSetExport(setId, true);
  const running = progress !== null && progress.setId === setId ? progress : null;
  const detail = loaded.data;

  async function remove() {
    setBusy(true);
    try {
      await call('trainingSets:delete', { setId });
      onBack();
    } catch (failure) {
      setError(describeError(failure));
      setDeleting(false);
    } finally {
      setBusy(false);
    }
  }

  async function cancelExport(jobId: string) {
    setCancelling(true);
    try {
      await call('jobs:cancel', { jobId });
    } catch (failure) {
      setError(describeError(failure));
      setCancelling(false);
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <Breadcrumb listLabel={TRAINING_SETS_LABEL} current={detail?.name ?? null} onList={onBack} />
      {(error ?? loaded.error) !== null && (
        <p role="alert" className={ALERT}>
          {error ?? loaded.error}
        </p>
      )}
      {detail !== null && (
        <TrainingSetHeader
          detail={detail}
          exporting={running !== null}
          onSaved={loaded.reload}
          onError={setError}
          onExport={() => setExportOpen(true)}
          onDelete={() => setDeleting(true)}
        />
      )}
      {running !== null && (
        <CountProgressView
          done={running.done}
          total={running.total}
          cancelling={running.cancelling || cancelling}
          label={EXPORT_PROGRESS_LABEL}
          onCancel={() => void cancelExport(running.jobId)}
        />
      )}
      <TrainingSetMembers setId={setId} onChanged={loaded.reload} onError={setError} />
      {exportOpen && (
        <ExportTrainingSetDialog
          setId={setId}
          onClose={() => setExportOpen(false)}
          onStarted={() => {
            setExportOpen(false);
            setCancelling(false);
          }}
        />
      )}
      <ConfirmDialog
        open={deleting}
        title={DELETE_TRAINING_SET_QUESTION}
        confirmLabel={DELETE_LABEL}
        busy={busy}
        onConfirm={() => void remove()}
        onCancel={() => setDeleting(false)}
      />
    </div>
  );
}
