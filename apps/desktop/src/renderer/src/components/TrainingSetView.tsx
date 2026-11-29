import { useState, type Dispatch, type SetStateAction } from 'react';
import type { TrainingSetDetail, TrainingSetExportProgress } from '@assetforge/contracts';
import { call, describeError } from '../api';
import { useLoad } from '../hooks/useLoad';
import { DELETE_LABEL } from '../labels';
import {
  DELETE_TRAINING_SET_QUESTION,
  DELETE_TRAINING_SET_TITLE,
  EXPORT_LABEL,
  EXPORT_PROGRESS_LABEL,
  EXPORT_TRAINING_SET_TITLE_TOOLTIP,
  setCountsText,
  TRAINING_SET_DESCRIPTION_LABEL,
  TRAINING_SET_NAME_LABEL,
  TRAINING_SETS_LABEL,
} from '../labels/training-sets';
import { useTrainingSetExport } from '../use-training-set-export';
import { ALERT, BUTTON, MUTED } from '../ui';
import { Breadcrumb } from './Breadcrumb';
import { CommitInput } from './CommitInput';
import { ConfirmDialog } from './ConfirmDialog';
import { CountProgressView } from './CountProgressView';
import { ExportTrainingSetDialog } from './ExportTrainingSetDialog';
import { TrainingSetMembers } from './TrainingSetMembers';

// One training set: its name and description, its members and the export.

/** The props of `TrainingSetView`. */
interface Props {
  /** The set shown. */
  setId: string;
  /** Back to the list; also called when the set is gone. */
  onBack(): void;
}

/** What saving one field of the set needs. */
interface FieldSave {
  setId: string;
  field: 'name' | 'description';
  value: string;
  onSaved(): void;
  onError(message: string | null): void;
}

/**
 * Saves one field of the set.
 *
 * @param request the set, the field and the callbacks
 * @returns false when the save failed, so the input keeps the typed text
 */
async function saveField({ setId, field, value, onSaved, onError }: FieldSave): Promise<false | undefined> {
  onError(null);
  try {
    await call('trainingSets:update', { setId, [field]: value });
    onSaved();
    return undefined;
  } catch (failure) {
    onError(describeError(failure));
    return false;
  }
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
 * The name and description fields of the set.
 *
 * @param props the set and the callbacks
 * @returns the fields
 */
function SetFields({ detail, onSaved, onError }: Pick<HeaderProps, 'detail' | 'onSaved' | 'onError'>) {
  const save = (field: FieldSave['field']) => (value: string) =>
    saveField({ setId: detail.id, field, value, onSaved, onError });
  return (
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
  );
}

/**
 * The name and description fields, the counts, Export and Delete.
 *
 * @param props the set and the callbacks
 * @returns the header
 */
function TrainingSetHeader({ detail, exporting, onSaved, onError, onExport, onDelete }: HeaderProps) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-start justify-between gap-4">
        <SetFields detail={detail} onSaved={onSaved} onError={onError} />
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

/** What deleting the set needs. */
interface DeleteRequest {
  setId: string;
  setBusy(busy: boolean): void;
  setDeleting(deleting: boolean): void;
  onError(message: string | null): void;
  onBack(): void;
}

/**
 * Deletes the set and returns to the list; a refusal stays on the view.
 *
 * @param request the set and the callbacks
 * @returns nothing; resolves when the request is answered
 */
async function deleteSet({ setId, setBusy, setDeleting, onError, onBack }: DeleteRequest): Promise<void> {
  setBusy(true);
  try {
    await call('trainingSets:delete', { setId });
    onBack();
  } catch (failure) {
    onError(describeError(failure));
    setDeleting(false);
  } finally {
    setBusy(false);
  }
}

/** What cancelling the export needs. */
interface CancelRequest {
  jobId: string;
  setCancelling(cancelling: boolean): void;
  onError(message: string | null): void;
}

/**
 * Cancels the job of the running export.
 *
 * @param request the job and the callbacks
 * @returns nothing; resolves when the request is answered
 */
async function cancelExport({ jobId, setCancelling, onError }: CancelRequest): Promise<void> {
  setCancelling(true);
  try {
    await call('jobs:cancel', { jobId });
  } catch (failure) {
    onError(describeError(failure));
    setCancelling(false);
  }
}

/** The state of the dialogs of the view. */
interface DialogsProps {
  setId: string;
  exportOpen: boolean;
  deleting: boolean;
  busy: boolean;
  setExportOpen: Dispatch<SetStateAction<boolean>>;
  onConfirmDelete(): void;
  onCancelDelete(): void;
}

/**
 * The export dialog and the delete confirmation.
 *
 * @param props what is open and the callbacks
 * @returns the dialogs
 */
function SetDialogs(props: DialogsProps) {
  const { setId, exportOpen, deleting, busy, setExportOpen } = props;
  return (
    <>
      {exportOpen && (
        <ExportTrainingSetDialog
          setId={setId}
          onClose={() => setExportOpen(false)}
          onStarted={() => setExportOpen(false)}
        />
      )}
      <ConfirmDialog
        open={deleting}
        title={DELETE_TRAINING_SET_QUESTION}
        confirmLabel={DELETE_LABEL}
        busy={busy}
        onConfirm={props.onConfirmDelete}
        onCancel={props.onCancelDelete}
      />
    </>
  );
}

/**
 * The progress of the running export with Cancel.
 *
 * @param props the progress, whether a cancel was asked here and the cancel callback
 * @returns the progress view
 */
function ExportRunning(props: {
  running: NonNullable<TrainingSetExportProgress>;
  onError(message: string | null): void;
}) {
  const { running, onError } = props;
  const [cancelling, setCancelling] = useState(false);
  return (
    <CountProgressView
      done={running.done}
      total={running.total}
      cancelling={running.cancelling || cancelling}
      label={EXPORT_PROGRESS_LABEL}
      onCancel={() => void cancelExport({ jobId: running.jobId, setCancelling, onError })}
    />
  );
}

/**
 * The error line, when there is an error.
 *
 * @param props the message, or null
 * @returns the alert, or nothing
 */
function ErrorLine({ message }: { message: string | null }) {
  if (message === null) return null;
  return (
    <p role="alert" className={ALERT}>
      {message}
    </p>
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
  const loaded = useLoad(() => call('trainingSets:get', { setId }), [setId]);
  const progress: TrainingSetExportProgress | null = useTrainingSetExport(setId, true);
  const running = progress !== null && progress.setId === setId ? progress : null;
  const detail = loaded.data;
  const shownError = error ?? loaded.error;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <Breadcrumb
        listLabel={TRAINING_SETS_LABEL}
        current={detail?.name ?? null}
        onList={onBack}
        busy={loaded.loading}
      />
      <ErrorLine message={shownError} />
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
      {running !== null && <ExportRunning running={running} onError={setError} />}
      <TrainingSetMembers setId={setId} onChanged={loaded.reload} onError={setError} />
      <SetDialogs
        setId={setId}
        exportOpen={exportOpen}
        deleting={deleting}
        busy={busy}
        setExportOpen={setExportOpen}
        onConfirmDelete={() => void deleteSet({ setId, setBusy, setDeleting, onError: setError, onBack })}
        onCancelDelete={() => setDeleting(false)}
      />
    </div>
  );
}
