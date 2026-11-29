import type { TrainingSetDetail, TrainingSetRef, TrainingSetSummary } from '@assetforge/contracts';
import { foldSearchWord, searchWords, type TrainingSetRepository } from '@assetforge/core';
import { and, asc, count, eq, sql, type SQL } from 'drizzle-orm';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { qualified } from './qualified.js';
import { file, fileCaption, trainingSet, trainingSetMember } from './schema.js';
import { addMembers, memberAvailable, memberStates, removeMembers } from './training-set-members.js';

// The training sets of a workspace: the rows of the sets, their list and the sets a file belongs to. The members
// are in `training-set-members.ts`.

/** The number of members of a set, as a correlated subquery. */
const memberCount = sql<number>`(select count(*) from ${trainingSetMember} where ${qualified(trainingSetMember, trainingSetMember.setId)} = ${qualified(trainingSet, trainingSet.id)})`;

/**
 * The training sets of a workspace over its database.
 *
 * @param database the workspace database
 * @returns the repository
 */
export function createTrainingSetRepository(database: BetterSQLite3Database): TrainingSetRepository {
  return {
    list: async (request) => listSets(database, request),
    get: async (id) => getSet(database, id),
    insert: async (row) => insertSet(database, row),
    update: async (id, change) => updateSet(database, id, change),
    remove: async (id) => database.delete(trainingSet).where(eq(trainingSet.id, id)).run().changes > 0,
    addMembers: (request) => addMembers(database, request),
    removeMembers: (request) => removeMembers(database, request),
    setsOfFile: async (fileId) => setsOfFile(database, fileId),
    memberStates: (setId) => memberStates(database, setId),
  };
}

/**
 * The condition of a list query: every folded word must be contained in the name or the description.
 *
 * @param query the typed text; undefined for none
 * @returns the condition; undefined without words
 */
function queryMatches(query: string | undefined): SQL | undefined {
  if (query === undefined) return undefined;
  const conditions = searchWords(query)
    .map(foldSearchWord)
    .map(
      (word) =>
        sql`(instr(af_fold(${qualified(trainingSet, trainingSet.name)}), ${word}) > 0
          or instr(af_fold(${qualified(trainingSet, trainingSet.description)}), ${word}) > 0)`,
    );
  return conditions.length === 0 ? undefined : and(...conditions);
}

/**
 * One page of sets ordered by name key, then id.
 *
 * @param database the workspace database
 * @param request the query and the page
 * @returns the page and the total
 */
function listSets(
  database: BetterSQLite3Database,
  request: Parameters<TrainingSetRepository['list']>[0],
): { items: TrainingSetSummary[]; total: number } {
  const where = queryMatches(request.query);
  return database.transaction(
    (transaction) => {
      const items = transaction
        .select({
          id: trainingSet.id,
          name: trainingSet.name,
          description: trainingSet.description,
          memberCount,
          updatedAt: trainingSet.updatedAt,
        })
        .from(trainingSet)
        .where(where)
        .orderBy(asc(trainingSet.nameKey), asc(trainingSet.id))
        .limit(request.limit)
        .offset(request.offset)
        .all();
      const total = transaction.select({ n: count() }).from(trainingSet).where(where).get()?.n ?? 0;
      return { items, total };
    },
    { behavior: 'deferred' },
  );
}

/**
 * One set with the number of its members an export would leave out.
 *
 * @param database the workspace database
 * @param id the set
 * @returns the set; null for an unknown id
 */
function getSet(database: BetterSQLite3Database, id: string): TrainingSetDetail | null {
  return database.transaction(
    (transaction) => {
      const row = transaction
        .select({
          id: trainingSet.id,
          name: trainingSet.name,
          description: trainingSet.description,
          memberCount,
          createdAt: trainingSet.createdAt,
          updatedAt: trainingSet.updatedAt,
        })
        .from(trainingSet)
        .where(eq(trainingSet.id, id))
        .get();
      if (row === undefined) return null;
      const counts = transaction
        .select({
          unavailable: sql<number>`coalesce(sum(case when ${memberAvailable()} then 0 else 1 end), 0)`,
          withoutCaption: sql<number>`coalesce(sum(case when ${memberAvailable()}
            and not exists (select 1 from ${fileCaption} where ${qualified(fileCaption, fileCaption.fileId)} = ${qualified(file, file.id)})
            then 1 else 0 end), 0)`,
        })
        .from(trainingSetMember)
        .innerJoin(file, eq(file.id, trainingSetMember.fileId))
        .where(eq(trainingSetMember.setId, id))
        .get();
      return { ...row, withoutCaption: counts?.withoutCaption ?? 0, unavailable: counts?.unavailable ?? 0 };
    },
    { behavior: 'deferred' },
  );
}

/**
 * Inserts a set unless its name key exists.
 *
 * @param database the workspace database
 * @param row the id, names, description and time
 * @returns whether it was inserted
 */
function insertSet(
  database: BetterSQLite3Database,
  row: Parameters<TrainingSetRepository['insert']>[0],
): 'inserted' | 'name_taken' {
  return database.transaction((transaction) => {
    const taken = transaction
      .select({ id: trainingSet.id })
      .from(trainingSet)
      .where(eq(trainingSet.nameKey, row.nameKey));
    if (taken.get() !== undefined) return 'name_taken';
    transaction
      .insert(trainingSet)
      .values({
        id: row.id,
        name: row.name,
        nameKey: row.nameKey,
        description: row.description,
        createdAt: row.now,
        updatedAt: row.now,
      })
      .run();
    return 'inserted';
  });
}

/**
 * Changes the name and description of a set.
 *
 * @param database the workspace database
 * @param id the set
 * @param change the new values and the time
 * @returns whether it was updated, is unknown or the name key belongs to another set
 */
function updateSet(
  database: BetterSQLite3Database,
  id: string,
  change: Parameters<TrainingSetRepository['update']>[1],
): 'updated' | 'missing' | 'name_taken' {
  return database.transaction((transaction) => {
    const known = transaction.select({ id: trainingSet.id }).from(trainingSet).where(eq(trainingSet.id, id)).get();
    if (known === undefined) return 'missing';
    if (change.nameKey !== undefined) {
      const owner = transaction
        .select({ id: trainingSet.id })
        .from(trainingSet)
        .where(eq(trainingSet.nameKey, change.nameKey))
        .get();
      if (owner !== undefined && owner.id !== id) return 'name_taken';
    }
    transaction
      .update(trainingSet)
      .set({
        ...(change.name === undefined ? {} : { name: change.name }),
        ...(change.nameKey === undefined ? {} : { nameKey: change.nameKey }),
        ...(change.description === undefined ? {} : { description: change.description }),
        updatedAt: change.now,
      })
      .where(eq(trainingSet.id, id))
      .run();
    return 'updated';
  });
}

/**
 * The sets a file belongs to.
 *
 * @param database the workspace database
 * @param fileId the file
 * @returns the sets ordered by name key, then id
 */
function setsOfFile(database: BetterSQLite3Database, fileId: string): TrainingSetRef[] {
  return database
    .select({ id: trainingSet.id, name: trainingSet.name })
    .from(trainingSetMember)
    .innerJoin(trainingSet, eq(trainingSet.id, trainingSetMember.setId))
    .where(eq(trainingSetMember.fileId, fileId))
    .orderBy(asc(trainingSet.nameKey), asc(trainingSet.id))
    .all();
}
