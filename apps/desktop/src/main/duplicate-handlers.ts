import { IMAGE_FINGERPRINT_JOB, NotFoundError, type WorkspaceManager } from '@assetforge/core';
import type { IpcHandlers } from './ipc.js';
import type { JobHost } from './job-host.js';

type Handlers = Pick<
  IpcHandlers,
  | 'duplicates:status'
  | 'duplicates:list'
  | 'duplicates:group'
  | 'duplicates:setPaused'
  | 'duplicates:retry'
  | 'duplicates:dismiss'
>;
/** Keeps catalog reads separate from explicit review decisions and queue controls. */
export function createDuplicateHandlers(manager: WorkspaceManager, jobs: JobHost): Handlers {
  return {
    'duplicates:status': () => manager.read((session) => session.database.duplicates.stats()),
    'duplicates:list': (query) => manager.read((session) => session.database.duplicates.search(query)),
    'duplicates:group': (query) => manager.read((session) => session.database.duplicates.group(query)),
    'duplicates:setPaused': async ({ paused }) => {
      await manager.exclusive((session) => session.database.duplicates.setPaused(paused));
      if (paused) {
        const active = await manager.read(async (session) =>
          (
            await Promise.all(
              ['queued', 'running', 'retry_wait'].map((status) =>
                session.database.jobs.listByStatus(status as 'queued' | 'running' | 'retry_wait'),
              ),
            )
          )
            .flat()
            .filter((job) => job.type === IMAGE_FINGERPRINT_JOB),
        );
        await Promise.all(active.map((job) => jobs.cancel(job.id)));
      }
      return {};
    },
    'duplicates:retry': async () => {
      await manager.exclusive((session) => session.database.duplicates.retryUnavailable());
      return {};
    },
    'duplicates:dismiss': async ({ referenceId, fileId, ignored }) => {
      await manager.exclusive(async (session) => {
        const [reference, file] = await Promise.all([
          session.database.files.get(referenceId),
          session.database.files.get(fileId),
        ]);
        if (!reference?.sha256 || !file?.sha256 || reference.deletedAt || file.deletedAt)
          throw new NotFoundError('File does not exist');
        await session.database.duplicates.ignore(reference.sha256, file.sha256, ignored);
      });
      return {};
    },
  };
}
