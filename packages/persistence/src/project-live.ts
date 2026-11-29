import { sql, type SQL } from 'drizzle-orm';
import { qualified } from './qualified.js';
import { project } from './schema.js';

// The live rule for projects: a project is in the trash while `deleted_at` is set. Its assignments stay stored, so
// every reader of projects or of assignments carries one of these conditions.

/**
 * The ids of the trashed projects, read once per statement. `unlikely` tells the planner that few projects are
 * trashed, so it reads them through `project_deleted_at_idx` instead of scanning `project`.
 *
 * @returns the uncorrelated subquery
 */
const trashedProjectIds = (): SQL =>
  sql`(select ${qualified(project, project.id)} from ${project} where unlikely(${qualified(project, project.deletedAt)} is not null))`;

/**
 * The project is outside the trash. The unary `+` keeps SQLite from walking `project_deleted_at_idx` for the live
 * rows.
 *
 * @param deletedAt the `deleted_at` column of the project row to test; the table `project` by default
 * @returns the condition
 */
export const projectIsLive = (deletedAt: SQL = qualified(project, project.deletedAt)): SQL =>
  sql`+${deletedAt} is null`;

/**
 * The project with this id is outside the trash, for a row that holds only the id (an assignment).
 *
 * @param projectId the project id column
 * @returns the condition
 */
export const projectIdIsLive = (projectId: SQL): SQL => sql`${projectId} not in ${trashedProjectIds()}`;
