import { RotateCcw, X } from 'lucide-react';
import { useState } from 'react';
import {
  ACTIVE_JOB_STATUSES,
  ANALYZE_FILE_JOB,
  CAPTION_FILE_JOB,
  FILE_DOWNLOAD_JOB,
  IMAGE_GENERATE_JOB,
  MAX_ATTEMPTS,
  type JobStatus,
  type JobView,
  type ProviderList,
} from '@assetforge/contracts';
import { formatDateTime, shortUrl } from '../format';
import {
  CANCEL_JOB_LABEL,
  JOB_RESULT_LABELS,
  JOB_TYPE_LABELS,
  jobStatusLabel,
  nextTryTitle,
  RETRY_JOB_LABEL,
} from '../labels';
import { exportResultText } from '../labels/training-sets';
import { useProviders } from '../provider-context';
import { ICON_BUTTON, MUTED } from '../ui';
import { FileName, type FileLink } from './JobFileName';
import { laneName } from './MoveJobsDialog';
import { ShowExportFolderButton } from './ShowExportFolderButton';

// The cells of one loaded job row of the Jobs grid.

/** The statuses a job can be cancelled in. */
const CANCELLABLE: ReadonlySet<JobStatus> = new Set(ACTIVE_JOB_STATUSES);
/** The statuses a job can be retried in. */
const RETRYABLE: ReadonlySet<JobStatus> = new Set(['failed', 'cancelled']);

/**
 * The label of a job type.
 *
 * @param type the job type
 * @returns its label, or the type itself when it has none
 */
function jobLabel(type: string): string {
  return JOB_TYPE_LABELS[type] ?? type;
}

/**
 * The provider of an analysis, caption or generation job: the current entry name (or the stored one) and the
 * model when there is one (an upscale has none); the host of a download; '—' for other jobs.
 *
 * @param list the provider list; null while it is not loaded
 * @param job the job
 * @returns the text
 */
function providerText(list: ProviderList | null, job: JobView): string {
  if (job.type === FILE_DOWNLOAD_JOB) return job.host ?? '—';
  if (job.type !== ANALYZE_FILE_JOB && job.type !== CAPTION_FILE_JOB && job.type !== IMAGE_GENERATE_JOB) return '—';
  const name = laneName(list, job.providerId, job.providerName);
  return job.model === null ? name : `${name} · ${job.model}`;
}

/** The props of {@link JobCells}. */
interface JobCellsProps {
  job: JobView;
  /** Receives the message when the export folder cannot be opened. */
  onFolderFailure?(message: string): void;
  /** The tab index of the action buttons and the file link. */
  tabIndex: number;
  onCancel(): void;
  onRetry(): void;
}

/** The props of {@link JobCells}: those of its actions plus the file link. */
interface JobCellsWithLinkProps extends JobCellsProps {
  fileLink: FileLink;
}

/**
 * The text of the file cell and its tooltip: the set of an export, else the file, else the address of a download
 * (shortened; the full address is in the tooltip).
 *
 * @param job the job
 * @returns the text and the tooltip
 */
function fileCellText(job: JobView): { text: string; title: string | undefined } {
  const exportView = job.trainingSetExport;
  const text = exportView?.setName ?? job.fileName ?? (job.url === null ? '—' : shortUrl(job.url));
  return { text, title: exportView?.setName ?? job.fileName ?? job.url ?? undefined };
}

/**
 * The counts of a finished export.
 *
 * @param job the job
 * @returns the text; empty for another job or while the counts are unknown
 */
function exportDetail(job: JobView): string {
  return job.trainingSetExport === null ? '' : exportResultText(job.trainingSetExport);
}

/**
 * The status cell: the result of a succeeded job or the status, with the next try of a waiting job as tooltip.
 *
 * @param job the job
 * @returns the text and the tooltip
 */
function statusCell(job: JobView): { text: string; title: string | undefined } {
  const text =
    job.status === 'succeeded' && job.result !== null ? JOB_RESULT_LABELS[job.result] : jobStatusLabel(job.status);
  const title =
    job.status === 'retry_wait' && job.runAfter !== null ? nextTryTitle(formatDateTime(job.runAfter)) : undefined;
  return { text, title };
}

/**
 * The cells of a loaded job row.
 *
 * @param props the job, the tab index, the file link and the callbacks
 * @returns the cells
 */
export function JobCells({ job, tabIndex, fileLink, onCancel, onRetry }: JobCellsWithLinkProps) {
  const { list } = useProviders();
  const provider = providerText(list, job);
  const { text: fileText, title: fileTitle } = fileCellText(job);
  const [folderFailure, setFolderFailure] = useState<string | null>(null);
  const detail = job.errorMessage ?? folderFailure ?? exportDetail(job);
  const status = statusCell(job);
  return (
    <>
      <span role="gridcell" className="truncate">
        {jobLabel(job.type)}
      </span>
      <span role="gridcell" className="truncate font-medium" title={fileTitle}>
        <FileName job={job} text={fileText} tabIndex={tabIndex} fileLink={fileLink} />
      </span>
      <span role="gridcell" className="truncate" title={provider}>
        {provider}
      </span>
      <span role="gridcell" className={`truncate ${job.status === 'failed' ? 'text-danger' : ''}`} title={status.title}>
        {status.text}
      </span>
      <span role="gridcell" className="truncate tabular-nums">
        {`${job.attempt} / ${MAX_ATTEMPTS}`}
      </span>
      <span role="gridcell" className="truncate">
        {formatDateTime(job.createdAt)}
      </span>
      <span role="gridcell" className={`truncate ${MUTED}`} title={detail === '' ? undefined : detail}>
        {detail}
      </span>
      <JobActions
        job={job}
        tabIndex={tabIndex}
        onCancel={onCancel}
        onRetry={onRetry}
        onFolderFailure={setFolderFailure}
      />
    </>
  );
}

/**
 * The actions cell: Cancel while the job is active, Retry once it failed or was cancelled.
 *
 * @param props the job, the tab index and the callbacks
 * @returns the cell
 */
function JobActions({ job, tabIndex, onCancel, onRetry, onFolderFailure }: JobCellsProps) {
  return (
    <span role="gridcell" className="sticky right-0 flex h-full items-center justify-end bg-surface">
      {job.status === 'succeeded' && job.trainingSetExport !== null && onFolderFailure !== undefined && (
        <ShowExportFolderButton jobId={job.id} tabIndex={tabIndex} onFailure={onFolderFailure} />
      )}
      {CANCELLABLE.has(job.status) && (
        <button
          type="button"
          className={ICON_BUTTON}
          tabIndex={tabIndex}
          title={CANCEL_JOB_LABEL}
          aria-label={CANCEL_JOB_LABEL}
          onClick={onCancel}
        >
          <X size={16} aria-hidden />
        </button>
      )}
      {RETRYABLE.has(job.status) && (
        <button
          type="button"
          className={ICON_BUTTON}
          tabIndex={tabIndex}
          title={RETRY_JOB_LABEL}
          aria-label={RETRY_JOB_LABEL}
          onClick={onRetry}
        >
          <RotateCcw size={16} aria-hidden />
        </button>
      )}
    </span>
  );
}
