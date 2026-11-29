import {
  findAssetsByName,
  listTrashedAssets,
  mergeAssets,
  purgeAsset,
  restoreAsset,
  trashAsset,
  type WorkspaceManager,
  errorLogLine,
  InvalidOperationError,
  writeLine,
} from '@assetforge/core';
import { logPurgeFailure, touchingJobs } from './file-handlers.js';
import type { IpcHandlers } from './ipc.js';
import type { JobHost } from './job-host.js';
import { mainLog } from './main-log.js';

// Kept free of Electron imports. Every channel goes through `exclusive`: the use cases check before they write, and
// the lookups read state that a running trash or merge changes.

/** The channels of the asset trash, the asset merge and the same-name lookup. */
export type AssetTrashHandlers = Pick<
  IpcHandlers,
  | 'assets:trash'
  | 'assets:trashMany'
  | 'assets:restore'
  | 'assets:purge'
  | 'assets:listTrashed'
  | 'assets:merge'
  | 'assets:findByName'
  | 'assets:operationProgress'
  | 'assets:cancelOperation'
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
    // Answered by the asset lane; until then the batch refuses.
    'assets:trashMany': () => Promise.reject(new InvalidOperationError('Not implemented')),
    // No progress tracker yet: nothing runs and nothing can be cancelled.
    'assets:operationProgress': async () => null,
    'assets:cancelOperation': async () => ({ cancelling: false }),
    'assets:restore': (request) => manager.exclusive((session) => restoreAsset(session, request.assetId)),
    'assets:purge': (request) =>
      touchingJobs(jobs, () =>
        manager.exclusive((session) => purgeAsset(session, jobs, request.assetId, logPurgeFailure)),
      ),
    'assets:listTrashed': (request) => manager.exclusive((session) => listTrashedAssets(session, request)),
    'assets:merge': (request) =>
      touchingJobs(jobs, () => manager.exclusive((session) => mergeAssets(session, request, logMergeFailure))),
    'assets:findByName': (request) =>
      manager.exclusive((session) => findAssetsByName(session, request.name, request.excludeId)),
  };
}

/**
 * Logs one file that a merge could not move: its id and the safe description of the error, never the message,
 * which may carry a cause or a path. Like the purge, every failure is logged.
 *
 * @param fileId the file that stayed with the source asset
 * @param error why it could not be moved
 */
function logMergeFailure(fileId: string, error: Error): void {
  writeLine(mainLog, errorLogLine('Merging assets left a file', { fileId }, error));
}
