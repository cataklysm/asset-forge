import {
  findAssetsByName,
  listTrashedAssets,
  mergeAssets,
  purgeAsset,
  restoreAsset,
  trashAsset,
  type WorkspaceManager,
} from '@assetforge/core';
import { logPurgeFailure, touchingJobs } from './file-handlers.js';
import type { IpcHandlers } from './ipc.js';
import type { JobHost } from './job-host.js';

// Kept free of Electron imports. Every channel goes through `exclusive`: the use cases check before they write, and
// the lookups read state that a running trash or merge changes.

/** The channels of the asset trash, the asset merge and the same-name lookup. */
export type AssetTrashHandlers = Pick<
  IpcHandlers,
  'assets:trash' | 'assets:restore' | 'assets:purge' | 'assets:listTrashed' | 'assets:merge' | 'assets:findByName'
>;

/**
 * Builds the asset trash channels. Trashing, purging and merging cancel or move the jobs of files, so the job
 * counter goes up and the scheduler looks again afterwards, also when the work failed.
 *
 * @param manager the workspace manager
 * @param jobs cancels the jobs of the files and learns about job rows changed here
 * @returns one handler per channel
 */
export function createAssetTrashHandlers(
  manager: WorkspaceManager,
  jobs: Pick<JobHost, 'cancel' | 'cancelAll' | 'changed' | 'wake'>,
): AssetTrashHandlers {
  return {
    'assets:trash': (request) =>
      touchingJobs(jobs, () => manager.exclusive((session) => trashAsset(session, jobs, request.assetId))).then(
        () => null,
      ),
    'assets:restore': (request) => manager.exclusive((session) => restoreAsset(session, request.assetId)),
    'assets:purge': (request) =>
      touchingJobs(jobs, () =>
        manager.exclusive((session) => purgeAsset(session, jobs, request.assetId, logPurgeFailure)),
      ),
    'assets:listTrashed': (request) => manager.exclusive((session) => listTrashedAssets(session, request)),
    'assets:merge': (request) =>
      touchingJobs(jobs, () => manager.exclusive((session) => mergeAssets(session, request))),
    'assets:findByName': (request) => manager.exclusive((session) => findAssetsByName(session, request.name)),
  };
}
