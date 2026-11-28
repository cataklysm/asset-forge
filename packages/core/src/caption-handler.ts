import { CAPTION_TEXT_MAX, cleanCaptionText, type CaptionFilePayload } from '@assetforge/contracts';
import { parseCaptionPayload } from './caption-payload.js';
import { JobError, reportEffect, type Job, type JobEffects, type JobHandler } from './job-types.js';
import { loadAnalysable, readModelImage } from './model-image.js';
import type { CaptionRecord } from './ports/caption-repositories.js';
import type { ModelImageSource, VisionProvider } from './ports/vision-provider.js';
import type { WorkspaceSession } from './session.js';

// The `vision.caption_file` job: asks the vision provider of the job's lane for a caption of one image. What it
// writes is decided by the repository in the transaction that stores it; a manual caption is never touched.

/** What the `vision.caption_file` job needs. */
export interface CaptionFileHandlerDependencies {
  /** The open workspace. */
  session: WorkspaceSession;
  /** The provider of the job's lane (its entry id) when the job runs; null when that entry does not exist or cannot be used. */
  vision: (lane: string) => VisionProvider | null;
  /** Makes the model JPEG of a file. */
  images: ModelImageSource;
  /** Told about the file once its caption or proposal was stored. */
  effects?: JobEffects;
}

/** A parsed caption job: its file, its payload and the provider of its lane. */
interface CaptionRun {
  /** The job. */
  job: Job;
  /** The file to caption. */
  fileId: string;
  /** The stored payload. */
  payload: CaptionFilePayload;
  /** The provider of the job's lane. */
  vision: VisionProvider;
}

/**
 * The handler of `vision.caption_file`. Holds no database transaction while it reads the image or waits for the
 * provider.
 *
 * @param dependencies the workspace, the providers of the lanes, the image maker and the effects
 * @returns the job handler
 */
export function createCaptionFileHandler(dependencies: CaptionFileHandlerDependencies): JobHandler {
  return {
    resourceClass: 'local_gpu',
    onInterrupted: 'requeue',
    run(job, signal) {
      return runCaption(dependencies, job, signal);
    },
  };
}

/**
 * One caption run: skip a file that already has what the start asked for, ask the provider, then store the result
 * by the decision table.
 *
 * @param dependencies the workspace, the providers of the lanes, the image maker and the effects
 * @param job the job
 * @param signal aborts the run; a cancelled run never writes
 * @returns resolves once the caption or the proposal is stored, or the job ended as already captioned
 * @throws `JobError` for every failure
 */
async function runCaption(dependencies: CaptionFileHandlerDependencies, job: Job, signal: AbortSignal): Promise<void> {
  const { session } = dependencies;
  const run = captionRunOf(dependencies, job);
  await loadAnalysable(session, run.fileId);
  // Without force a present caption is all the start asked for: nothing is sent.
  if (!run.payload.force && (await session.database.captions.get(run.fileId)).caption !== null) {
    await setAlreadyCaptioned(session, job);
    return;
  }
  const text = await askCaption(dependencies, run, signal);
  const outcome = await session.database.captions.applyJobResult({
    fileId: run.fileId,
    text,
    record: recordOf(run.payload),
    force: run.payload.force,
    now: session.now().toISOString(),
  });
  if (outcome === 'trashed' || outcome === 'missing') throw new JobError('file_unavailable');
  if (outcome === 'already_captioned') {
    await setAlreadyCaptioned(session, job);
    return;
  }
  reportEffect(dependencies.effects, (effects) => effects.fileChanged(run.fileId));
}

/**
 * The parsed job and the provider of its lane.
 *
 * @param dependencies the providers of the lanes
 * @param job the job
 * @returns the run
 * @throws `JobError('internal_error')` for a job without a file or a payload that does not parse;
 *   `JobError('provider_not_configured')` when the lane has no usable provider
 */
function captionRunOf(dependencies: CaptionFileHandlerDependencies, job: Job): CaptionRun {
  if (job.fileId === null) throw new JobError('internal_error');
  const payload = parseCaptionPayload(job.payload);
  const vision = job.lane === null ? null : dependencies.vision(job.lane);
  if (vision === null) throw new JobError('provider_not_configured');
  return { job, fileId: job.fileId, payload, vision };
}

/**
 * Sends the model JPEG with the prompt's text and nothing appended, and cleans the answer.
 *
 * @param dependencies the workspace and the image maker
 * @param run the parsed job
 * @param signal aborts the run
 * @returns the cleaned answer, cut at `CAPTION_TEXT_MAX`
 * @throws `JobError('file_unavailable')` when no image can be made, `JobError('invalid_response')` for an answer
 *   that is empty after cleaning, the provider's `JobError`, or the signal's reason when it aborted
 */
async function askCaption(
  dependencies: CaptionFileHandlerDependencies,
  run: CaptionRun,
  signal: AbortSignal,
): Promise<string> {
  const { image } = await readModelImage(dependencies.session, dependencies.images, run.fileId, signal);
  signal.throwIfAborted();
  const answer: unknown = await run.vision.describeImage({
    image,
    prompt: run.payload.prompt.text,
    model: run.payload.model,
    signal,
  });
  // Nothing is awaited between this check and the write, so a cancelled run never writes.
  signal.throwIfAborted();
  const text = typeof answer === 'string' ? cleanCaptionText(answer).slice(0, CAPTION_TEXT_MAX) : '';
  if (text === '') throw new JobError('invalid_response');
  return text;
}

/**
 * The record a caption of this payload carries.
 *
 * @param payload the stored payload
 * @returns the provider name, the model and the prompt name
 */
function recordOf(payload: CaptionFilePayload): CaptionRecord {
  return { providerName: payload.providerName, model: payload.model, promptName: payload.prompt.name };
}

/**
 * Records that the job wrote nothing because the file already had a caption. False only when the job is no longer
 * running, which is not a failure.
 *
 * @param session the open workspace
 * @param job the job
 * @returns whether the job was still running
 */
function setAlreadyCaptioned(session: WorkspaceSession, job: Job): Promise<boolean> {
  return session.database.jobs.setOutcome(job.id, {
    fileId: job.fileId,
    result: 'already_captioned',
    now: session.now().toISOString(),
  });
}
