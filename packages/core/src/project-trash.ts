import type { Project, TrashedProjectList } from '@assetforge/contracts';
import { InvalidOperationError, NotFoundError } from './errors.js';
import type { Page } from './ports/page.js';
import { requireProject, requireStoredProject, TRASHED_PROJECT_MESSAGE } from './require-project.js';
import type { WorkspaceSession } from './session.js';

/** The refusal of a restore or purge of a live project. */
const NOT_IN_TRASH = 'The project is not in the trash';

/**
 * Moves a live project to the trash; its assignments stay stored.
 *
 * @param session the open workspace
 * @param projectId the project
 * @returns resolves once the project is in the trash
 * @throws NotFoundError for an unknown project; InvalidOperationError for one already in the trash
 */
export async function trashProject(session: WorkspaceSession, projectId: string): Promise<void> {
  await requireProject(session, projectId);
  if (!(await session.database.projects.trash(projectId, session.now().toISOString()))) {
    throw new InvalidOperationError(TRASHED_PROJECT_MESSAGE);
  }
}

/**
 * A project that must be in the trash.
 *
 * @param session the open workspace
 * @param projectId the project
 * @returns resolves when it is in the trash
 * @throws NotFoundError for an unknown project; InvalidOperationError for a live one
 */
async function requireTrashedProject(session: WorkspaceSession, projectId: string): Promise<void> {
  const project = await requireStoredProject(session, projectId);
  if (project.deletedAt === null) throw new InvalidOperationError(NOT_IN_TRASH);
}

/**
 * Takes a project out of the trash with every assignment as it was.
 *
 * @param session the open workspace
 * @param projectId the project
 * @returns the restored project
 * @throws NotFoundError for an unknown project; InvalidOperationError for a live one
 */
export async function restoreProject(session: WorkspaceSession, projectId: string): Promise<Project> {
  await requireTrashedProject(session, projectId);
  const restored = await session.database.projects.restore(projectId, session.now().toISOString());
  if (restored !== null) return restored;
  // The project changed between the check and the write.
  await requireTrashedProject(session, projectId);
  throw new NotFoundError(`Project ${projectId} does not exist`);
}

/**
 * Deletes a project in the trash for good, with its assignments.
 *
 * @param session the open workspace
 * @param projectId the project
 * @returns resolves once it is gone
 * @throws NotFoundError for an unknown project; InvalidOperationError for a live one
 */
export async function purgeProject(session: WorkspaceSession, projectId: string): Promise<void> {
  await requireTrashedProject(session, projectId);
  const outcome = await session.database.projects.purge(projectId);
  if (outcome === 'not_trashed') throw new InvalidOperationError(NOT_IN_TRASH);
  if (outcome === 'missing') throw new NotFoundError(`Project ${projectId} does not exist`);
}

/**
 * One page of the projects in the trash, newest deletion first.
 *
 * @param session the open workspace
 * @param page the offset and the limit
 * @returns the page and the total
 */
export function listTrashedProjects(session: WorkspaceSession, page: Page): Promise<TrashedProjectList> {
  return session.database.projects.listTrashed(page);
}

/**
 * The number of projects in the trash.
 *
 * @param session the open workspace
 * @returns the count
 */
export function trashedProjectCount(session: WorkspaceSession): Promise<number> {
  return session.database.projects.countTrashed();
}

/**
 * Purges every project in the trash for `emptyTrash`. A project that is gone or no longer in the trash when its turn
 * comes counts as neither purged nor failed; any other failure counts one and the rest are still tried.
 *
 * @param session the open workspace
 * @returns how many projects were purged and how many failed
 */
export async function purgeTrashedProjects(session: WorkspaceSession): Promise<{ purged: number; failed: number }> {
  const result = { purged: 0, failed: 0 };
  for (const projectId of await session.database.projects.listTrashedIds()) {
    try {
      await purgeProject(session, projectId);
      result.purged++;
    } catch (error) {
      if (error instanceof NotFoundError || error instanceof InvalidOperationError) continue;
      result.failed++;
    }
  }
  return result;
}
