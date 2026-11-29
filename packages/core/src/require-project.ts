import { TRASHED_PROJECT_MESSAGE, type Project } from '@assetforge/contracts';
import { InvalidOperationError, NotFoundError } from './errors.js';
import type { WorkspaceSession } from './session.js';

export { TRASHED_PROJECT_MESSAGE };

/**
 * A live project; the one check every use case on a project starts with.
 *
 * @param session the open workspace
 * @param projectId the project
 * @returns the project
 * @throws `NotFoundError` (`not_found`) for an unknown project; `InvalidOperationError` (`invalid_operation`,
 *   `TRASHED_PROJECT_MESSAGE`) for a project in the trash
 */
export async function requireProject(session: WorkspaceSession, projectId: string): Promise<Project> {
  const project = await requireStoredProject(session, projectId);
  if (project.deletedAt !== null) throw new InvalidOperationError(TRASHED_PROJECT_MESSAGE);
  return project;
}

/**
 * A project that must exist, in the trash or not: for restore and purge.
 *
 * @param session the open workspace
 * @param projectId the project
 * @returns the project
 * @throws `NotFoundError` (`not_found`) for an unknown project
 */
export async function requireStoredProject(session: WorkspaceSession, projectId: string): Promise<Project> {
  const project = await session.database.projects.get(projectId);
  if (project === null) throw new NotFoundError(`Project ${projectId} does not exist`);
  return project;
}
