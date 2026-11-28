import {
  analysisJobFields,
  captionJobFields,
  CAPTION_FILE_JOB,
  CaptionFilePayloadSchema,
  VISION_JOB_TYPES,
} from '@assetforge/contracts';
import { adoptForProvider, rewriteForProvider } from './analysis-payload.js';
import { rewriteCaptionForProvider } from './caption-payload.js';
import { InvalidOperationError } from './errors.js';
import type { WorkspaceSession } from './session.js';

// The lane helpers of the vision jobs (analysis and caption): reroute, adoption of unrouted jobs, names and counts.

/** The waiting vision jobs of one lane. */
interface WaitingLane {
  /** The lane; null for jobs without a provider. */
  lane: string | null;
  /** The provider name in the lane's newest payload; null when there is none. */
  payloadName: string | null;
  /** The number of waiting jobs. */
  waiting: number;
}

/**
 * Moves every waiting (`queued` or `retry_wait`) vision job of `fromLane` onto the provider `to` with `model`, in
 * one transaction: an analysis job gets payload v4 with the new name and model (prompt and mode kept), a caption job
 * the new entry id, name and model (prompt and force kept); attempt 0, due at once. Running and finished jobs stay.
 * The host checks that `to` exists and wakes the scheduler.
 *
 * @param session the open workspace
 * @param request the source lane, the target provider and the model
 * @returns how many jobs were moved
 * @throws `InvalidOperationError` when the source and the target are the same
 */
export async function rerouteJobs(
  session: WorkspaceSession,
  request: { fromLane: string | null; to: { id: string; name: string }; model: string },
): Promise<{ moved: number }> {
  if (request.fromLane === request.to.id)
    throw new InvalidOperationError('Jobs cannot be moved onto the same provider');
  const to = { id: request.to.id, name: request.to.name, model: request.model };
  const moved = await session.database.jobs.rerouteWaiting({
    types: VISION_JOB_TYPES,
    fromLane: request.fromLane,
    toLane: request.to.id,
    rewrite: (payload, type) => rewrittenPayload(payload, type, to),
    now: session.now().toISOString(),
  });
  return { moved };
}

/**
 * The payload of a moved vision job. A caption payload that does not parse is moved unchanged, so one broken row
 * does not roll back the whole move; it fails when it runs, as it would have in its old lane.
 *
 * @param payload the stored payload
 * @param type the job type
 * @param to the target entry's id and name and the model
 * @returns the rewritten payload
 */
function rewrittenPayload(payload: unknown, type: string, to: { id: string; name: string; model: string }): unknown {
  if (type !== CAPTION_FILE_JOB) return rewriteForProvider(payload, to);
  if (!CaptionFilePayloadSchema.safeParse(payload).success) return payload;
  return rewriteCaptionForProvider(payload, to);
}

/**
 * Assigns every active analysis job without a provider to `entry` (payload v4 keeping its model, mode and
 * prompt). A v1 row stays unassigned when the entry has no tagging model. Caption jobs always have a lane and are
 * left alone.
 *
 * @param session the open workspace
 * @param entry the provider entry
 * @returns how many were assigned
 */
export function assignUnroutedJobs(
  session: WorkspaceSession,
  entry: { id: string; name: string; taggingModel: string | null },
): Promise<number> {
  return session.database.jobs.assignLane({
    types: VISION_JOB_TYPES,
    lane: entry.id,
    rewrite: (payload, type) => (type === CAPTION_FILE_JOB ? null : adoptForProvider(payload, entry)),
    now: session.now().toISOString(),
  });
}

/**
 * The provider name in the newest vision job of the lane.
 *
 * @param session the open workspace
 * @param lane the lane; null for jobs without a provider
 * @returns the name; null when there is none or it predates analysis payload v4
 */
export async function laneName(session: WorkspaceSession, lane: string | null): Promise<string | null> {
  return providerNameOf(await session.database.jobs.latestPayloadOfLane(VISION_JOB_TYPES, lane));
}

/**
 * The provider name an analysis or caption payload carries.
 *
 * @param payload the raw payload; null when there is none
 * @returns the name; null without a payload or for one that carries none
 */
function providerNameOf(payload: unknown): string | null {
  if (payload === null) return null;
  return analysisJobFields(payload).providerName ?? captionJobFields(payload).providerName;
}

/**
 * The waiting vision jobs per lane, with the provider name from the lane's newest payload, in one read.
 *
 * @param session the open workspace
 * @returns one entry per lane with waiting jobs
 */
export async function listWaitingLanes(session: WorkspaceSession): Promise<WaitingLane[]> {
  const lanes = await session.database.jobs.waitingByLane(VISION_JOB_TYPES);
  return lanes.map(({ lane, waiting, latestPayload }) => ({
    lane,
    payloadName: providerNameOf(latestPayload),
    waiting,
  }));
}

/**
 * Counts the vision jobs (analysis and caption) of the lane in `queued`, `retry_wait`, `running` or
 * `waiting_remote`.
 *
 * @param session the open workspace
 * @param lane the lane
 * @returns how many
 */
export function countActiveAnalysisJobs(session: WorkspaceSession, lane: string): Promise<number> {
  return session.database.jobs.countActiveInLane(VISION_JOB_TYPES, lane);
}
