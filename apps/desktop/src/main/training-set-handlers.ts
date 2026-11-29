import type { TrainingSetChannel } from '@assetforge/contracts';
import {
  addTrainingSetFiles,
  createTrainingSet,
  deleteTrainingSet,
  getTrainingSet,
  listTrainingSets,
  previewTrainingSetExport,
  removeTrainingSetFiles,
  startTrainingSetExport,
  trainingSetsOfFile,
  updateTrainingSet,
  type ExportFolders,
  type ExportProgressTracker,
  type WorkspaceManager,
} from '@assetforge/core';
import type { IpcHandlers } from './ipc.js';
import { markJobsChanged } from './job-handlers.js';
import type { JobHost } from './job-host.js';

// Kept free of Electron imports. Every channel but `exportProgress` needs an open workspace: reads run through
// `manager.read`, writes through `manager.exclusive`. The export start is a write although it only enqueues: the core
// start (set lookup, snapshot, folder name, enqueue) is not atomic, and the exclusive queue is what keeps two starts
// from racing. No set name, directory or file name is logged here.

/** What the training set channels work with. */
export interface TrainingSetHandlerDependencies {
  /** The workspace manager. */
  manager: WorkspaceManager;
  /** The job host the queued export job runs on. */
  jobs: Pick<JobHost, 'wake' | 'changed'>;
  /** The file system side of the export. */
  folders: ExportFolders;
  /** The in-memory progress of the running export. */
  progress: ExportProgressTracker;
}

/**
 * Builds the `trainingSets:*` channels.
 *
 * @param dependencies what the channels work with
 * @returns one handler per channel
 */
export function createTrainingSetHandlers(
  dependencies: TrainingSetHandlerDependencies,
): Pick<IpcHandlers, TrainingSetChannel> {
  const { manager, progress } = dependencies;
  return {
    'trainingSets:list': (request) => manager.read((session) => listTrainingSets(session, request)),
    'trainingSets:get': (request) => manager.read((session) => getTrainingSet(session, request.setId)),
    'trainingSets:forFile': (request) => manager.read((session) => trainingSetsOfFile(session, request.fileId)),
    'trainingSets:previewExport': (request) =>
      manager.read((session) => previewTrainingSetExport(session, request.setId)),
    'trainingSets:create': (request) => manager.exclusive((session) => createTrainingSet(session, request)),
    'trainingSets:update': (request) => manager.exclusive((session) => updateTrainingSet(session, request)),
    'trainingSets:delete': (request) => manager.exclusive((session) => removeSet(session, request.setId)),
    'trainingSets:addFiles': (request) => manager.exclusive((session) => addTrainingSetFiles(session, request)),
    'trainingSets:removeFiles': (request) => manager.exclusive((session) => removeTrainingSetFiles(session, request)),
    'trainingSets:export': (request) => startExport(dependencies, request),
    'trainingSets:exportProgress': async () => progress.current(),
  };
}

/**
 * Deletes a set and answers the empty response of the channel.
 *
 * @param session the open workspace
 * @param setId the training set
 * @returns an empty answer
 */
async function removeSet(
  session: Parameters<typeof deleteTrainingSet>[0],
  setId: string,
): Promise<Record<string, never>> {
  await deleteTrainingSet(session, setId);
  return {};
}

/**
 * Queues the export in the workspace queue and tells the job host about it once it is stored.
 *
 * @param dependencies the workspace manager, the job host and the export folders
 * @param request the set, the directory and what to do with members without a caption
 * @returns the id of the queued job
 */
async function startExport(
  dependencies: TrainingSetHandlerDependencies,
  request: Parameters<typeof startTrainingSetExport>[2],
): Promise<{ jobId: string }> {
  const result = await dependencies.manager.exclusive((session) =>
    startTrainingSetExport(session, dependencies.folders, request),
  );
  markJobsChanged(dependencies.jobs);
  return result;
}
