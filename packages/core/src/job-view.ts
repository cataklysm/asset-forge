import {
  ANALYZE_FILE_JOB,
  FILE_DOWNLOAD_JOB,
  IMAGE_GENERATE_JOB,
  SITE_CRAWL_JOB,
  TRAINING_SET_EXPORT_JOB,
  TrainingSetExportPayloadSchema,
  analysisJobFields,
  analysisJobMode,
  CAPTION_FILE_JOB,
  captionJobFields,
  downloadJobFields,
  type JobResult,
  type JobView,
  type TrainingSetExportResult,
} from '@assetforge/contracts';
import type { Job } from './job-types.js';

// The one mapping of a job to the row the Jobs screen and the analysis dialog show.

/** What a job view shows besides the job itself, read next to it. */
export interface JobViewDetails {
  /** The name of the job's file; null without one or when it is gone. */
  fileName: string | null;
  /** The generation an `image.generate` job runs, as it is recorded; null for other jobs or when it is gone. */
  generation: { providerName: string | null; model: string | null } | null;
  /** The stored result of the job; null for none. */
  result: JobResult | null;
  /** The stored result of a training set export job; null for other jobs and while it has none. */
  exportResult: TrainingSetExportResult | null;
}

/**
 * A job as a view: a download shows its address and host and no provider, a generation shows the provider and
 * model of its record, an extraction has no provider, and an analysis or a caption job shows those of its payload.
 * Only an analysis job has a mode.
 *
 * @param job the job
 * @param details the file name, the generation and the result read next to it
 * @returns the view
 */
export function jobViewOf(job: Job, details: JobViewDetails): JobView {
  const isDownload = job.type === FILE_DOWNLOAD_JOB;
  return {
    ...providerFieldsOf(job, details),
    mode: job.type === ANALYZE_FILE_JOB ? analysisJobMode(job.payload) : null,
    id: job.id,
    type: job.type,
    status: job.status,
    attempt: job.attempt,
    fileId: job.fileId,
    fileName: details.fileName,
    errorCode: job.errorCode,
    errorMessage: job.errorMessage,
    createdAt: job.createdAt,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
    runAfter: job.runAfter,
    // Download and extraction lanes identify hosts, never providers.
    providerId: isDownload || isLaneWithoutProvider(job.type) ? null : job.lane,
    ...(isDownload ? downloadJobFields(job.payload) : { url: null, host: null }),
    result: details.result,
    trainingSetExport: trainingSetExportOf(job, details),
  };
}

/**
 * The provider name and model a view shows.
 *
 * @param job the job
 * @param details the generation read next to it
 * @returns the provider name and the model
 */
function providerFieldsOf(job: Job, details: JobViewDetails): { providerName: string | null; model: string | null } {
  if (job.type === IMAGE_GENERATE_JOB) {
    return { providerName: details.generation?.providerName ?? null, model: details.generation?.model ?? null };
  }
  if (job.type === FILE_DOWNLOAD_JOB || job.type === TRAINING_SET_EXPORT_JOB)
    return { providerName: null, model: null };
  if (job.type === CAPTION_FILE_JOB) return captionJobFields(job.payload);
  return analysisJobFields(job.payload);
}

/**
 * Whether the lane of a job names something other than a provider: an extraction or an export.
 *
 * @param type the job type
 * @returns true for jobs whose lane is not a provider id
 */
function isLaneWithoutProvider(type: string): boolean {
  return type === SITE_CRAWL_JOB || type === TRAINING_SET_EXPORT_JOB;
}

/**
 * The part of a training set export a view shows: the names of its payload and the counts of its result. The
 * directory of the payload is never part of it.
 *
 * @param job the job
 * @param details the stored result read next to it
 * @returns the names and counts; null for any other job; empty names for an unreadable payload
 */
function trainingSetExportOf(job: Job, details: JobViewDetails): JobView['trainingSetExport'] {
  if (job.type !== TRAINING_SET_EXPORT_JOB) return null;
  const payload = TrainingSetExportPayloadSchema.safeParse(job.payload);
  const result = details.exportResult;
  return {
    setName: payload.success ? payload.data.setName : '',
    folderName: payload.success ? payload.data.folderName : '',
    exported: result?.exported ?? null,
    skippedUnavailable: result?.skippedUnavailable ?? null,
    skippedNoCaption: result?.skippedNoCaption ?? null,
  };
}
