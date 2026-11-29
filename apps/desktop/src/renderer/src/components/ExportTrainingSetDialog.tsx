import { useEffect, useState } from 'react';
import type { MissingCaption, TrainingSetExportPreview } from '@assetforge/contracts';
import { call, describeError } from '../api';
import { formatBytes } from '../format';
import { CANCEL_LABEL } from '../labels';
import {
  CHOOSE_FOLDER_LABEL,
  EXPORT_EMPTY_TEXT_LABEL,
  EXPORT_FOLDER_LABEL,
  EXPORT_LABEL,
  EXPORT_TRAINING_SET_TITLE,
  exportCounts,
  FILES_WITHOUT_CAPTION_LABEL,
  SKIP_LABEL,
} from '../labels/training-sets';
import { ALERT, BUTTON, FOCUS, INPUT, MUTED } from '../ui';
import { Dialog } from './Dialog';

/** The props of `ExportTrainingSetDialog`. */
interface Props {
  setId: string;
  onClose(): void;
  /** Called with the job id once the export is queued. */
  onStarted(jobId: string): void;
}

/**
 * What an export would write under one choice for the members without a caption.
 *
 * @param preview the counts of the set
 * @param missing the choice
 * @returns the files written, the files left out and the bytes written
 */
function countsFor(preview: TrainingSetExportPreview, missing: MissingCaption) {
  if (missing === 'empty') {
    return {
      exported: preview.exportable + preview.withoutCaption,
      skipped: preview.unavailable,
      bytes: preview.bytes + preview.withoutCaptionBytes,
    };
  }
  return { exported: preview.exportable, skipped: preview.withoutCaption + preview.unavailable, bytes: preview.bytes };
}

/**
 * The choice between leaving members without a caption out and writing an empty text for them.
 *
 * @param props the choice and its callback
 * @returns the radio group
 */
function MissingCaptionChoice({ value, onChange }: { value: MissingCaption; onChange(value: MissingCaption): void }) {
  const options: [MissingCaption, string][] = [
    ['skip', SKIP_LABEL],
    ['empty', EXPORT_EMPTY_TEXT_LABEL],
  ];
  return (
    <fieldset className="flex flex-col gap-2 text-sm text-text">
      <legend className={`mb-1 ${MUTED}`}>{FILES_WITHOUT_CAPTION_LABEL}</legend>
      {options.map(([choice, text]) => (
        <label key={choice} className="inline-flex items-center gap-2">
          <input
            type="radio"
            name="missing-caption"
            className={`accent-accent ${FOCUS}`}
            checked={value === choice}
            onChange={() => onChange(choice)}
          />
          {text}
        </label>
      ))}
    </fieldset>
  );
}

/**
 * Reads the counts of the set once; a failure becomes the error text.
 *
 * @param setId the set
 * @param setError receives the error text
 * @returns the preview, or null while it loads
 */
function usePreview(setId: string, setError: (message: string) => void): TrainingSetExportPreview | null {
  const [preview, setPreview] = useState<TrainingSetExportPreview | null>(null);
  useEffect(() => {
    let current = true;
    call('trainingSets:previewExport', { setId }).then(
      (answer) => current && setPreview(answer),
      (failure: unknown) => current && setError(describeError(failure)),
    );
    return () => {
      current = false;
    };
  }, [setId, setError]);
  return preview;
}

/** What the folder picker needs. */
interface PickRequest {
  setDirectory(directory: string): void;
  setError(message: string): void;
}

/**
 * Asks the main process for a folder; a cancelled picker changes nothing.
 *
 * @param request the setters
 * @returns nothing; resolves when the picker is closed
 */
async function pickDirectory({ setDirectory, setError }: PickRequest): Promise<void> {
  try {
    const picked = await call('dialog:pickExportDirectory', {});
    if (picked !== null) setDirectory(picked);
  } catch (failure) {
    setError(describeError(failure));
  }
}

/** What the start needs. */
interface StartRequest {
  setId: string;
  directory: string;
  missingCaption: MissingCaption;
  setStarting(starting: boolean): void;
  setError(message: string | null): void;
  onStarted(jobId: string): void;
}

/**
 * Queues the export; a refusal becomes the error text.
 *
 * @param request the export request and the callbacks
 * @returns nothing; resolves when the request is answered
 */
async function startExport(request: StartRequest): Promise<void> {
  const { setId, directory, missingCaption, setStarting, setError, onStarted } = request;
  setStarting(true);
  setError(null);
  try {
    const { jobId } = await call('trainingSets:export', { setId, directory, missingCaption });
    onStarted(jobId);
  } catch (failure) {
    setError(describeError(failure));
  } finally {
    setStarting(false);
  }
}

/**
 * The chosen folder, read-only, and the button that picks it.
 *
 * @param props the folder and the pick callback
 * @returns the row
 */
function FolderRow({ directory, onPick }: { directory: string | null; onPick(): void }) {
  return (
    <div className="flex items-center gap-2">
      <input
        readOnly
        aria-label={EXPORT_FOLDER_LABEL}
        title={directory ?? undefined}
        className={`min-w-0 flex-1 ${INPUT}`}
        value={directory ?? ''}
      />
      <button type="button" className={BUTTON} onClick={onPick}>
        {CHOOSE_FOLDER_LABEL}
      </button>
    </div>
  );
}

/**
 * Cancel and Export.
 *
 * @param props the close callback, whether Export is blocked and the export callback
 * @returns the buttons
 */
function ExportButtons(props: { onClose(): void; blocked: boolean; onExport(): void }) {
  return (
    <div className="flex justify-end gap-2">
      <button type="button" className={BUTTON} onClick={props.onClose}>
        {CANCEL_LABEL}
      </button>
      <button type="button" className={BUTTON} disabled={props.blocked} onClick={props.onExport}>
        {EXPORT_LABEL}
      </button>
    </div>
  );
}

/**
 * Exports a training set: the folder, the choice for members without a caption, and the counts.
 *
 * @param props the set, the close and the started callback
 * @returns the dialog
 */
export function ExportTrainingSetDialog({ setId, onClose, onStarted }: Props) {
  const [directory, setDirectory] = useState<string | null>(null);
  const [missing, setMissing] = useState<MissingCaption>('skip');
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const preview = usePreview(setId, setError);
  const counts = preview === null ? null : countsFor(preview, missing);
  const blocked = directory === null || starting || counts === null || counts.exported === 0;
  const exportNow = () => {
    if (directory === null) return;
    void startExport({ setId, directory, missingCaption: missing, setStarting, setError, onStarted });
  };
  return (
    <Dialog open title={EXPORT_TRAINING_SET_TITLE} onClose={onClose}>
      <div className="space-y-3">
        {error !== null && (
          <p role="alert" className={ALERT}>
            {error}
          </p>
        )}
        <FolderRow directory={directory} onPick={() => void pickDirectory({ setDirectory, setError })} />
        <MissingCaptionChoice value={missing} onChange={setMissing} />
        {counts !== null && (
          <p className={`text-sm tabular-nums ${MUTED}`} title={formatBytes(counts.bytes)}>
            {exportCounts(counts)}
          </p>
        )}
        <ExportButtons onClose={onClose} blocked={blocked} onExport={exportNow} />
      </div>
    </Dialog>
  );
}
