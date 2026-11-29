import type { IpcHandlers } from './ipc.js';

// The IPC handlers of the training sets, the export folder and the export directory dialog. Filled in by the desktop
// lane; until then every channel rejects.

/** The channels this file answers. */
export type TrainingSetHandlers = Pick<
  IpcHandlers,
  | 'trainingSets:list'
  | 'trainingSets:get'
  | 'trainingSets:create'
  | 'trainingSets:update'
  | 'trainingSets:delete'
  | 'trainingSets:addFiles'
  | 'trainingSets:removeFiles'
  | 'trainingSets:forFile'
  | 'trainingSets:previewExport'
  | 'trainingSets:export'
  | 'trainingSets:exportProgress'
  | 'dialog:pickExportDirectory'
  | 'jobs:showExportFolder'
>;

/**
 * Rejects every call until the desktop lane wires the real handlers.
 *
 * @returns one handler per channel
 */
export function createTrainingSetHandlers(): TrainingSetHandlers {
  const notImplemented = (): Promise<never> => Promise.reject(new Error('not implemented'));
  return {
    'trainingSets:list': notImplemented,
    'trainingSets:get': notImplemented,
    'trainingSets:create': notImplemented,
    'trainingSets:update': notImplemented,
    'trainingSets:delete': notImplemented,
    'trainingSets:addFiles': notImplemented,
    'trainingSets:removeFiles': notImplemented,
    'trainingSets:forFile': notImplemented,
    'trainingSets:previewExport': notImplemented,
    'trainingSets:export': notImplemented,
    'trainingSets:exportProgress': notImplemented,
    'dialog:pickExportDirectory': notImplemented,
    'jobs:showExportFolder': notImplemented,
  };
}
