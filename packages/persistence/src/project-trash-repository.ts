import type { Project, TrashedProjectList } from '@assetforge/contracts';
import type { Page, ProjectRepository } from '@assetforge/core';
import { and, asc, count, desc, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { assetIdIsLive } from './asset-live.js';
import { toProject } from './project-rows.js';
import { qualified } from './qualified.js';
import { project, projectAsset } from './schema.js';

// The project trash: moving a project to the trash and back, deleting it for good and listing the trash. A trashed
// project keeps every assignment; only its mark changes.

/** The answer of a purge. */
type PurgeOutcome = Awaited<ReturnType<ProjectRepository['purge']>>;

/**
 * Marks a live project as trashed and sets its update time to the same moment.
 *
 * @param database the workspace database
 * @param id the project
 * @param deletedAt when it was trashed
 * @returns false for an unknown or an already trashed project
 */
export async function trashProject(database: BetterSQLite3Database, id: string, deletedAt: string): Promise<boolean> {
  const result = database
    .update(project)
    .set({ deletedAt, updatedAt: deletedAt })
    .where(and(eq(project.id, id), isNull(project.deletedAt)))
    .run();
  return result.changes > 0;
}

/**
 * Clears the mark of a trashed project and sets its update time; the assignments are untouched.
 *
 * @param database the workspace database
 * @param id the project
 * @param updatedAt the new update time
 * @returns the project; null for an unknown or a live project
 */
export async function restoreProject(
  database: BetterSQLite3Database,
  id: string,
  updatedAt: string,
): Promise<Project | null> {
  const row = database
    .update(project)
    .set({ deletedAt: null, updatedAt })
    .where(and(eq(project.id, id), isNotNull(project.deletedAt)))
    .returning()
    .get();
  return row ? toProject(row) : null;
}

/**
 * Deletes a trashed project and its assignments in one transaction.
 *
 * @param database the workspace database
 * @param id the project
 * @returns `purged`, or why nothing was written
 */
export async function purgeProject(database: BetterSQLite3Database, id: string): Promise<PurgeOutcome> {
  return database.transaction((transaction) => {
    const row = transaction.select({ deletedAt: project.deletedAt }).from(project).where(eq(project.id, id)).get();
    if (!row) return 'missing';
    if (row.deletedAt === null) return 'not_trashed';
    transaction.delete(projectAsset).where(eq(projectAsset.projectId, id)).run();
    transaction.delete(project).where(eq(project.id, id)).run();
    return 'purged';
  });
}

/**
 * One page of the trashed projects, newest deletion first, then id.
 *
 * @param database the workspace database
 * @param page the offset and the limit
 * @returns the page and the total
 */
export async function listTrashedProjects(database: BetterSQLite3Database, page: Page): Promise<TrashedProjectList> {
  return database.transaction(
    (transaction) => {
      const items = transaction
        .select({
          id: project.id,
          name: project.name,
          status: project.status,
          deletedAt: sql<string>`${project.deletedAt}`,
          assetCount: sql<number>`(select count(*) from ${projectAsset} where ${qualified(projectAsset, projectAsset.projectId)} = ${qualified(project, project.id)} and ${assetIdIsLive(qualified(projectAsset, projectAsset.assetId))})`,
        })
        .from(project)
        .where(isNotNull(project.deletedAt))
        .orderBy(desc(project.deletedAt), asc(project.id))
        .limit(page.limit)
        .offset(page.offset)
        .all();
      return { items, total: countTrashedIn(transaction) };
    },
    { behavior: 'deferred' },
  );
}

/**
 * The number of trashed projects inside an open read.
 *
 * @param reader the open transaction or the database
 * @returns the count
 */
function countTrashedIn(reader: Pick<BetterSQLite3Database, 'select'>): number {
  return reader.select({ n: count() }).from(project).where(isNotNull(project.deletedAt)).get()?.n ?? 0;
}

/**
 * The number of trashed projects.
 *
 * @param database the workspace database
 * @returns the count
 */
export async function countTrashedProjects(database: BetterSQLite3Database): Promise<number> {
  return countTrashedIn(database);
}

/**
 * The ids of every trashed project.
 *
 * @param database the workspace database
 * @returns the ids, newest deletion first
 */
export async function listTrashedProjectIds(database: BetterSQLite3Database): Promise<string[]> {
  return database
    .select({ id: project.id })
    .from(project)
    .where(isNotNull(project.deletedAt))
    .orderBy(desc(project.deletedAt), asc(project.id))
    .all()
    .map((row) => row.id);
}
