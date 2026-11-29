import { InvalidOperationError, type WorkspaceManager } from '@assetforge/core';
import type { IpcHandlers } from './ipc.js';

// Kept free of Electron imports. Every channel goes through `exclusive`: the project trash writes assignments' owner.

/** The channels of the project trash. */
export type ProjectTrashHandlers = Pick<
  IpcHandlers,
  'projects:trash' | 'projects:restore' | 'projects:purge' | 'projects:listTrashed'
>;

/**
 * Refuses an answer that holds no project.
 *
 * @param restored the restored project, or null
 * @returns the project
 */
function requireRestored<T>(restored: T | null): T {
  if (restored === null) throw new InvalidOperationError('Not implemented');
  return restored;
}

/**
 * Builds the project trash channels. The repository methods behind them are not implemented yet and refuse with
 * `invalid_operation`; the project trash task replaces them with the use cases.
 *
 * @param manager the workspace manager
 * @returns one handler per channel
 */
export function createProjectTrashHandlers(manager: WorkspaceManager): ProjectTrashHandlers {
  return {
    'projects:trash': (request) =>
      manager.exclusive((session) =>
        session.database.projects.trash(request.projectId, session.now().toISOString()).then(() => null),
      ),
    'projects:restore': (request) =>
      manager.exclusive((session) =>
        session.database.projects.restore(request.projectId, session.now().toISOString()).then(requireRestored),
      ),
    'projects:purge': (request) =>
      manager.exclusive((session) => session.database.projects.purge(request.projectId).then(() => null)),
    'projects:listTrashed': (request) => manager.exclusive((session) => session.database.projects.listTrashed(request)),
  };
}
