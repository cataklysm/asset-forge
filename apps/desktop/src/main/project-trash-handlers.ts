import {
  listTrashedProjects,
  purgeProject,
  restoreProject,
  trashProject,
  type WorkspaceManager,
} from '@assetforge/core';
import type { IpcHandlers } from './ipc.js';

// Kept free of Electron imports. Every channel goes through `exclusive`: the use cases check the mark before they
// write, so two requests for one project never both pass the check.

/** The channels of the project trash. */
export type ProjectTrashHandlers = Pick<
  IpcHandlers,
  'projects:trash' | 'projects:restore' | 'projects:purge' | 'projects:listTrashed'
>;

/**
 * Builds the project trash channels. A project owns no files and no jobs, so no job host is involved.
 *
 * @param manager the workspace manager
 * @returns one handler per channel
 */
export function createProjectTrashHandlers(manager: WorkspaceManager): ProjectTrashHandlers {
  return {
    'projects:trash': (request) =>
      manager.exclusive((session) => trashProject(session, request.projectId)).then(() => null),
    'projects:restore': (request) => manager.exclusive((session) => restoreProject(session, request.projectId)),
    'projects:purge': (request) =>
      manager.exclusive((session) => purgeProject(session, request.projectId)).then(() => null),
    'projects:listTrashed': (request) => manager.exclusive((session) => listTrashedProjects(session, request)),
  };
}
