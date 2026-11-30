import {
  createAssetOperationTracker,
  findAssetsByName,
  getTrashedAsset,
  listTrashedAssets,
  mergeAssets,
  purgeAsset,
  restoreAsset,
  trashAsset,
  trashAssets,
  type AssetBatchItem,
  type AssetOperationHooks,
  type AssetOperationTracker,
  type WorkspaceManager,
  errorLogLine,
  writeLine,
} from '@assetforge/core';
import type { AssetBatchResult, AssetOperationProgress } from '@assetforge/contracts';
import { logPurgeFailure, touchingJobs } from './file-handlers.js';
import { toIpcError, type IpcHandlers } from './ipc.js';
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
  | 'assets:getTrashed'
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
  const tracker = createAssetOperationTracker();
  return {
    'assets:trash': (request) =>
      touchingJobs(jobs, () => manager.exclusive((session) => trashAsset(session, jobs, request.assetId))).then(
        () => null,
      ),
    // One exclusive run for the whole batch; every asset does what `assets:trash` does.
    'assets:trashMany': (request) =>
      touchingJobs(jobs, () => manager.exclusive((session) => trashAssets(session, jobs, request.assetIds))).then(
        batchResultOf,
      ),
    // Both read or mark the running merge or purge without the queue, which that operation holds. Without a
    // workspace nothing runs, so they answer nothing and false.
    'assets:operationProgress': async (): Promise<AssetOperationProgress | null> => tracker.current(),
    'assets:cancelOperation': async () => ({ cancelling: tracker.cancel() }),
    'assets:restore': (request) => manager.exclusive((session) => restoreAsset(session, request.assetId)),
    'assets:purge': (request) =>
      touchingJobs(jobs, () =>
        manager.exclusive((session) =>
          tracked(tracker, 'purge', request.assetId, (hooks) =>
            purgeAsset(session, jobs, request.assetId, logPurgeFailure, hooks),
          ),
        ),
      ),
    'assets:listTrashed': (request) => manager.readStable((session) => listTrashedAssets(session, request)),
    'assets:getTrashed': (request) => manager.readStable((session) => getTrashedAsset(session, request.assetId)),
    'assets:merge': (request) =>
      touchingJobs(jobs, () =>
        manager.exclusive((session) =>
          tracked(tracker, 'merge', request.sourceId, (hooks) => mergeAssets(session, request, logMergeFailure, hooks)),
        ),
      ),
    'assets:findByName': (request) =>
      manager.readStable((session) => findAssetsByName(session, request.name, request.excludeId)),
  };
}

/**
 * The wire form of a batch: each failure as an IPC error beside its asset.
 *
 * @param items the outcome of every asset of the batch
 * @returns the batch result
 */
function batchResultOf(items: AssetBatchItem[]): AssetBatchResult {
  return {
    items: items.map(({ assetId, error }) => ({
      assetId,
      error: error === null ? null : toIpcError(error, 'assets:trashMany'),
    })),
  };
}

/**
 * Runs a merge or purge under the tracker; the tracker is cleared when the work ends, however it ends, so a cancel
 * never reaches the next operation.
 *
 * @param tracker the tracker of the handlers
 * @param kind merge or purge
 * @param assetId the merge source or the purged asset
 * @param run the work, given the hooks to report to
 * @returns what the work answered
 */
async function tracked<T>(
  tracker: AssetOperationTracker,
  kind: AssetOperationProgress['kind'],
  assetId: string,
  run: (hooks: AssetOperationHooks) => Promise<T>,
): Promise<T> {
  const hooks = tracker.begin(kind, assetId);
  try {
    return await run(hooks);
  } finally {
    tracker.end();
  }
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
