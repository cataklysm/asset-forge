import type { TrainingSetMemberState, TrainingSetRepository } from '@assetforge/core';
import { PREVIEWABLE_MIME_TYPES } from '@assetforge/core';
import { and, count, eq, inArray, max, sql, type SQL } from 'drizzle-orm';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { fileAssetNotTrashed } from './asset-live.js';
import { qualified } from './qualified.js';
import { file, fileCaption, trainingSet, trainingSetMember } from './schema.js';

// The members of a training set: adding and removing them and reading what an export needs to know about each one.

/** The answer of adding members. */
type AddOutcome = Awaited<ReturnType<TrainingSetRepository['addMembers']>>;

/**
 * A member file an export can still write: complete, outside the file trash, not of a trashed asset and a
 * previewable raster image. Written against the outer `file` row.
 *
 * @returns the condition
 */
export const memberAvailable = (): SQL =>
  sql`(${qualified(file, file.status)} = 'complete' and ${qualified(file, file.deletedAt)} is null
    and ${fileAssetNotTrashed()} and ${qualified(file, file.mimeType)} in (${sql.join(
      PREVIEWABLE_MIME_TYPES.map((mimeType) => sql`${mimeType}`),
      sql`, `,
    )}))`;

/**
 * Adds files to a set in one transaction. Files already in the set are skipped; the new ones follow the highest
 * position in the order given. Nothing is written when the set would pass `max`.
 *
 * @param database the workspace database
 * @param request the set, the files in order, the time and the most members a set holds
 * @returns the files that were new, `full` when the set would pass `max`, `missing` for an unknown set
 */
export async function addMembers(
  database: BetterSQLite3Database,
  request: Parameters<TrainingSetRepository['addMembers']>[0],
): Promise<AddOutcome> {
  return database.transaction((transaction) => {
    const known = transaction.select({ id: trainingSet.id }).from(trainingSet).where(eq(trainingSet.id, request.setId));
    if (known.get() === undefined) return 'missing';
    const present = new Set(
      transaction
        .select({ fileId: trainingSetMember.fileId })
        .from(trainingSetMember)
        .where(and(eq(trainingSetMember.setId, request.setId), inArray(trainingSetMember.fileId, [...request.fileIds])))
        .all()
        .map((row) => row.fileId),
    );
    const added = [...new Set(request.fileIds)].filter((fileId) => !present.has(fileId));
    if (added.length === 0) return { added };
    const totals = transaction
      .select({ n: count(), top: max(trainingSetMember.position) })
      .from(trainingSetMember)
      .where(eq(trainingSetMember.setId, request.setId))
      .get();
    if ((totals?.n ?? 0) + added.length > request.max) return 'full';
    const first = (totals?.top ?? 0) + 1;
    transaction
      .insert(trainingSetMember)
      .values(
        added.map((fileId, index) => ({ setId: request.setId, fileId, position: first + index, addedAt: request.now })),
      )
      .run();
    transaction.update(trainingSet).set({ updatedAt: request.now }).where(eq(trainingSet.id, request.setId)).run();
    return { added };
  });
}

/**
 * Removes members in one transaction and sets the update time of the set when any was removed.
 *
 * @param database the workspace database
 * @param request the set, the files and the time
 * @returns how many members were removed
 */
export async function removeMembers(
  database: BetterSQLite3Database,
  request: Parameters<TrainingSetRepository['removeMembers']>[0],
): Promise<number> {
  return database.transaction((transaction) => {
    const removed = transaction
      .delete(trainingSetMember)
      .where(and(eq(trainingSetMember.setId, request.setId), inArray(trainingSetMember.fileId, [...request.fileIds])))
      .run().changes;
    if (removed > 0) {
      transaction.update(trainingSet).set({ updatedAt: request.now }).where(eq(trainingSet.id, request.setId)).run();
    }
    return removed;
  });
}

/**
 * Every member of a set in position order with its size, whether an export can write it and whether it has a caption.
 *
 * @param database the workspace database
 * @param setId the set
 * @returns the member states
 */
export async function memberStates(database: BetterSQLite3Database, setId: string): Promise<TrainingSetMemberState[]> {
  const rows = database
    .select({
      fileId: trainingSetMember.fileId,
      position: trainingSetMember.position,
      sizeBytes: file.sizeBytes,
      available: sql<number>`${memberAvailable()}`,
      hasCaption: sql<number>`exists (select 1 from ${fileCaption} where ${qualified(fileCaption, fileCaption.fileId)} = ${qualified(file, file.id)})`,
    })
    .from(trainingSetMember)
    .innerJoin(file, eq(file.id, trainingSetMember.fileId))
    .where(eq(trainingSetMember.setId, setId))
    .orderBy(trainingSetMember.position)
    .all();
  return rows.map((row) => ({
    fileId: row.fileId,
    position: row.position,
    sizeBytes: row.sizeBytes ?? 0,
    available: row.available === 1,
    hasCaption: row.hasCaption === 1,
  }));
}
