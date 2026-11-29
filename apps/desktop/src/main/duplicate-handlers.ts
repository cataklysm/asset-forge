import { IMAGE_FINGERPRINT_JOB, NotFoundError, type WorkspaceManager, type WorkspaceSession } from '@assetforge/core';
import type { IpcHandlers, IpcRequest } from './ipc.js';
import type { JobHost } from './job-host.js';

/** The duplicate-specific part of the workspace handler table. */
type Handlers = Pick<
  IpcHandlers,
  | 'duplicates:status'
  | 'duplicates:list'
  | 'duplicates:group'
  | 'duplicates:setPaused'
  | 'duplicates:retry'
  | 'duplicates:reset'
  | 'duplicates:dismiss'
>;
/** @param manager the open workspace @param jobs its scheduler @returns duplicate browsing and review channels */
export function createDuplicateHandlers(manager: WorkspaceManager, jobs: JobHost): Handlers {
  return {
    'duplicates:status': () => manager.read((session) => session.database.duplicates.stats()),
    'duplicates:list': (query) => manager.read((session) => session.database.duplicates.search(query)),
    'duplicates:group': (query) => manager.read((session) => session.database.duplicates.group(query)),
    'duplicates:setPaused': ({ paused }) => setIndexPaused(manager, jobs, paused),
    'duplicates:retry': () => retryIndex(manager),
    'duplicates:reset': ({ clearDismissed }) => resetIndex(manager, jobs, clearDismissed),
    'duplicates:dismiss': (request) => dismissPair(manager, request),
  };
}
/** @param session the workspace @returns active fingerprint jobs only */
async function activeIndexJobs(session: WorkspaceSession) {
  const pages = await Promise.all(
    (['queued', 'running', 'retry_wait'] as const).map((status) => session.database.jobs.listByStatus(status)),
  );
  return pages.flat().filter((job) => job.type === IMAGE_FINGERPRINT_JOB);
}
/** @param manager the workspace @param jobs its scheduler @param paused persistent control @returns IPC acknowledgement */
async function setIndexPaused(
  manager: WorkspaceManager,
  jobs: JobHost,
  paused: boolean,
): Promise<Record<string, never>> {
  await manager.exclusive((session) => session.database.duplicates.setPaused(paused));
  if (paused) {
    const active = await manager.read(activeIndexJobs);
    await Promise.all(active.map((job) => jobs.cancel(job.id)));
  }
  return {};
}
/** @param manager the workspace @returns acknowledgement after unavailable signatures become pending again */
async function retryIndex(manager: WorkspaceManager): Promise<Record<string, never>> {
  await manager.exclusive((session) => session.database.duplicates.retryUnavailable());
  return {};
}

/**
 * Stops just fingerprint work before invalidating its cache. Holding the workspace queue keeps the reset scoped
 * to the same database; aborted handlers check their signal before storing a late decoder response.
 *
 * @param session the locked workspace
 * @param jobs its scheduler
 * @param clearDismissed whether review decisions are reset too
 */
async function resetSessionIndex(session: WorkspaceSession, jobs: JobHost, clearDismissed: boolean): Promise<void> {
  const repository = session.database.duplicates;
  const { paused } = await repository.stats();
  await repository.setPaused(true);
  try {
    const active = await activeIndexJobs(session);
    await Promise.all(active.map((job) => jobs.cancel(job.id)));
    await repository.reset(clearDismissed);
  } catch (cause) {
    await repository.setPaused(paused);
    throw cause;
  }
  jobs.changed();
  jobs.wake();
}

/**
 * Resets the open workspace's duplicate scan and lets its background coordinator schedule fresh fingerprints.
 *
 * @param manager the open workspace
 * @param jobs its scheduler
 * @param clearDismissed whether dismissed pairs should reappear
 * @returns acknowledgement after the reset is stored
 */
async function resetIndex(
  manager: WorkspaceManager,
  jobs: JobHost,
  clearDismissed: boolean,
): Promise<Record<string, never>> {
  await manager.exclusive((session) => resetSessionIndex(session, jobs, clearDismissed));
  return {};
}
/** @param session the workspace @param request the explicitly chosen content pair */
async function storeDecision(session: WorkspaceSession, request: IpcRequest<'duplicates:dismiss'>): Promise<void> {
  const [reference, file] = await Promise.all([
    session.database.files.get(request.referenceId),
    session.database.files.get(request.fileId),
  ]);
  if (!reference?.sha256 || !file?.sha256 || reference.deletedAt || file.deletedAt)
    throw new NotFoundError('File does not exist');
  const assetIds = [...new Set([reference.assetId, file.assetId].filter((id): id is string => id !== null))];
  const assets = await Promise.all(assetIds.map((id) => session.database.assets.get(id)));
  if (assets.some((asset) => !asset || asset.deletedAt)) throw new NotFoundError('Asset does not exist');
  await session.database.duplicates.ignore(reference.sha256, file.sha256, request.ignored);
}
/** @param manager the workspace @param request the review decision @returns acknowledgement after persistence */
async function dismissPair(
  manager: WorkspaceManager,
  request: IpcRequest<'duplicates:dismiss'>,
): Promise<Record<string, never>> {
  await manager.exclusive((session) => storeDecision(session, request));
  return {};
}
