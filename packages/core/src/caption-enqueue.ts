import {
  CAPTION_FILE_JOB,
  type AnalysisTarget,
  type CaptionFilePayload,
  type CaptionPreview,
  type EnqueueCaptionResult,
} from '@assetforge/contracts';
import { ENQUEUE_CHUNK } from './analysis-enqueue.js';
import type { NewJob } from './job-types.js';
import { refuseTrashedTarget } from './require-asset.js';
import { PREVIEWABLE_MIME_TYPES } from './media-types.js';
import type { CaptionTargetEntry } from './ports/caption-repositories.js';
import type { WorkspaceSession } from './session.js';

// The start of caption jobs: what a start of a target would do, and one job per file it takes.

/** A caption start: the target, whether present captions are redone, and the resolved provider, model and prompt. */
export interface EnqueueCaptionRequest {
  /** The files the start covers. */
  target: AnalysisTarget;
  /** Also take files with a caption: an `ai` one is replaced, a `manual` one gets a proposal. */
  force: boolean;
  /** The model the jobs ask. */
  model: string;
  /** The provider entry; its id is the jobs' lane, its name is copied into the payload. */
  provider: { id: string; name: string };
  /** A copy of the caption prompt. */
  prompt: { name: string; text: string };
}

/**
 * What a caption start of this target would do, as counts. A file held by an active caption job counts as queued
 * whatever its caption.
 *
 * @param session the open workspace
 * @param request the target and whether present captions are redone
 * @returns the counts
 * @throws `InvalidOperationError` for an asset target in the trash
 */
export async function previewCaptions(
  session: WorkspaceSession,
  request: { target: AnalysisTarget; force: boolean },
): Promise<CaptionPreview> {
  await refuseTrashedTarget(session, request.target);
  const counts = await session.database.captionTargets.count({
    target: request.target,
    mimeTypes: PREVIEWABLE_MIME_TYPES,
  });
  const shared = { alreadyQueued: counts.alreadyQueued, notAnalysable: counts.notAnalysable };
  if (request.force) {
    return {
      toCaption: counts.missing,
      toReplace: counts.ai,
      toPropose: counts.manual,
      alreadyCaptioned: 0,
      ...shared,
    };
  }
  return {
    toCaption: counts.missing,
    toReplace: 0,
    toPropose: 0,
    alreadyCaptioned: counts.ai + counts.manual,
    ...shared,
  };
}

/**
 * Creates one caption job per file the start takes, read in keyset pages and inserted in chunks of at most
 * `ENQUEUE_CHUNK`. Not all or nothing: files that are unknown (listed ids only), cannot carry a caption, are already
 * queued or — without `force` — already have a caption are counted as skipped. Every job runs in the lane of the
 * provider entry and carries a copy of the prompt.
 *
 * @param session the open workspace
 * @param request the start
 * @returns the number of jobs and the skipped counts
 * @throws `InvalidOperationError` for an asset target in the trash
 */
export async function enqueueCaptions(
  session: WorkspaceSession,
  request: EnqueueCaptionRequest,
): Promise<EnqueueCaptionResult> {
  const { target } = request;
  await refuseTrashedTarget(session, target);
  const payload = payloadOf(request);
  const result: EnqueueCaptionResult = {
    enqueued: 0,
    skipped: { notFound: 0, notAnalysable: 0, alreadyQueued: 0, alreadyCaptioned: 0 },
  };
  let seen = 0;
  let operationId: string | null = null;
  let afterId: string | null = null;
  for (;;) {
    const page: CaptionTargetEntry[] = await session.database.captionTargets.page({
      target,
      mimeTypes: PREVIEWABLE_MIME_TYPES,
      afterId,
      limit: ENQUEUE_CHUNK,
    });
    seen += page.length;
    const jobs = jobsOfPage(session, page, request.provider.id, payload, result);
    operationId ??= jobs[0]?.id ?? null;
    for (const job of jobs) job.operation = { id: operationId!, name: 'Captions' };
    await insertJobs(session, jobs, result);
    if (page.length < ENQUEUE_CHUNK) break;
    afterId = page[page.length - 1]!.fileId;
  }
  if (target.kind === 'files') result.skipped.notFound = Math.max(new Set(target.fileIds).size - seen, 0);
  return result;
}

/**
 * The payload every job of a start carries.
 *
 * @param request the start
 * @returns a v1 payload with copies of the entry, the model and the prompt
 */
function payloadOf(request: EnqueueCaptionRequest): CaptionFilePayload {
  // Copied, so later edits or a deletion of the prompt never reach waiting jobs.
  return {
    v: 1,
    providerId: request.provider.id,
    providerName: request.provider.name,
    model: request.model,
    prompt: { name: request.prompt.name, text: request.prompt.text },
    force: request.force,
  };
}

/**
 * The jobs of one page; the files that are skipped are counted in `result`.
 *
 * @param session the open workspace
 * @param page the page of the target
 * @param lane the provider entry the jobs run on
 * @param payload the payload of every job
 * @param result the running counts, updated in place
 * @returns the new jobs, in page order
 */
function jobsOfPage(
  session: WorkspaceSession,
  page: CaptionTargetEntry[],
  lane: string,
  payload: CaptionFilePayload,
  result: EnqueueCaptionResult,
): NewJob[] {
  const jobs: NewJob[] = [];
  for (const entry of page) {
    if (!entry.captionable) {
      result.skipped.notAnalysable++;
      continue;
    }
    if (!payload.force && entry.origin !== null) {
      // As the preview counts it: a captioned file that is also queued counts as queued.
      if (entry.queued) result.skipped.alreadyQueued++;
      else result.skipped.alreadyCaptioned++;
      continue;
    }
    jobs.push({
      id: session.newId(),
      type: CAPTION_FILE_JOB,
      resourceClass: 'local_gpu',
      fileId: entry.fileId,
      lane,
      payload,
      dedupeKey: `${CAPTION_FILE_JOB}:${entry.fileId}`,
    });
  }
  return jobs;
}

/**
 * Inserts the jobs of one page in one call; a job whose file is already queued is counted as skipped.
 *
 * @param session the open workspace
 * @param jobs the jobs; nothing is written when there are none
 * @param result the running counts, updated in place
 * @returns resolves once the jobs are inserted
 */
async function insertJobs(session: WorkspaceSession, jobs: NewJob[], result: EnqueueCaptionResult): Promise<void> {
  if (jobs.length === 0) return;
  const inserted = await session.database.jobs.enqueue({ jobs, now: session.now().toISOString() });
  result.enqueued += inserted.length;
  result.skipped.alreadyQueued += jobs.length - inserted.length;
}
