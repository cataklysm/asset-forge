import type { FileSetChannel } from '@assetforge/contracts';
import { createFileSet, listFileSets, renameFileSet, requireFileSet, type WorkspaceManager } from '@assetforge/core';
import type { IpcHandlers } from './ipc.js';

/** Bounded set mutations run in the workspace queue; SQLite validates membership atomically.
 * @param manager workspace manager
 * @returns handlers
 */
export function createFileSetHandlers(manager: WorkspaceManager): Pick<IpcHandlers, FileSetChannel> {
  return {
    'fileSets:list': ({ assetId }) => manager.read((session) => listFileSets(session, assetId)),
    'fileSets:create': (request) => manager.exclusive((session) => createFileSet(session, request)),
    'fileSets:rename': (request) => manager.exclusive((session) => renameFileSet(session, request)),
    'fileSets:delete': ({ setId }) =>
      manager.exclusive(async (session) => {
        await requireFileSet(session, setId);
        await session.database.fileSets.remove(setId);
        return {};
      }),
    'fileSets:addFiles': ({ setId, fileIds }) =>
      manager.exclusive(async (session) => {
        await requireFileSet(session, setId);
        return { changed: await session.database.fileSets.addFiles(setId, fileIds) };
      }),
    'fileSets:removeFiles': ({ setId, fileIds }) =>
      manager.exclusive(async (session) => {
        await requireFileSet(session, setId);
        return { changed: await session.database.fileSets.removeFiles(setId, fileIds) };
      }),
  };
}
