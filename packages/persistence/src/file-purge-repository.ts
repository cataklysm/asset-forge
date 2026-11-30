import { IMAGE_GENERATE_JOB } from '@assetforge/contracts';
import {
  InvalidOperationError,
  RUNNING_GENERATION_MESSAGE,
  type FileDeletionRecord,
  type FileRepository,
} from '@assetforge/core';
import { and, asc, eq, isNotNull } from 'drizzle-orm';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import {
  asset,
  file,
  fileAnalysis,
  fileAnalysisProposal,
  fileCaption,
  fileCaptionProposal,
  fileMove,
  filePurge,
  fileTag,
  job,
} from './schema.js';
import { reindexAssets } from './search-index.js';
import { dropUnusedTags } from './tag-links.js';

/** The deletion and cleanup-journal portion of the file repository. */
type PurgeMethods = Pick<
  FileRepository,
  'purge' | 'purgeAttached' | 'listPurgedIds' | 'listPurgePaths' | 'forgetPurge'
>;
/** The placement the caller read, revalidated inside the deletion transaction. */
type AttachedPlacement = { assetId: string; relativePath: string };
/** The lifecycle fields used for the deletion decision. */
type PurgeRow = Pick<FileDeletionRecord, 'id' | 'deletedAt' | 'status' | 'assetId' | 'relativePath'>;

/**
 * The guarded permanent deletion operations and their durable binary cleanup journal.
 * @param database workspace connection
 * @returns the purge methods of the file repository
 */
export function createFilePurgeRepository(database: BetterSQLite3Database): PurgeMethods {
  return {
    purge: (id, purgedAt) => purge(database, id, purgedAt),
    purgeAttached: (input) => purge(database, input.id, input.purgedAt, input),
    listPurgedIds: () => listPurgedIds(database),
    listPurgePaths: () => listPurgePaths(database),
    forgetPurge: (id) => forgetPurge(database, id),
  };
}

/**
 * Deletes a file and writes its cleanup journal in one transaction, revalidating the caller's snapshot.
 * @param database workspace connection
 * @param id file id
 * @param purgedAt deletion time
 * @param attached expected placement for direct asset purges; absent for trashed or failed files
 * @returns whether the file was deleted; rejects while moving or generating
 */
async function purge(
  database: BetterSQLite3Database,
  id: string,
  purgedAt: string,
  attached?: AttachedPlacement,
): Promise<boolean> {
  return database.transaction((transaction) => {
    const row = transaction
      .select({
        id: file.id,
        deletedAt: file.deletedAt,
        status: file.status,
        assetId: file.assetId,
        relativePath: file.relativePath,
      })
      .from(file)
      .where(eq(file.id, id))
      .get();
    if (!row || !canPurge(transaction, row, attached)) return false;
    refuseActiveFile(transaction, id);
    deleteFileRows(transaction, id);
    if (row.deletedAt !== null || attached) {
      const insert = transaction
        .insert(filePurge)
        .values({ fileId: id, purgedAt, relativePath: attached ? row.relativePath : null });
      // A reused id must not discard an older cleanup path. A conflict rolls the entire direct purge back.
      if (attached) insert.run();
      else insert.onConflictDoNothing().run();
    }
    reindexAssets(transaction, [row.assetId]);
    return true;
  });
}

/**
 * @param database current transaction
 * @param row current lifecycle data
 * @param attached expected direct-purge placement
 * @returns whether this row still qualifies for permanent deletion
 */
function canPurge(database: BetterSQLite3Database, row: PurgeRow, attached?: AttachedPlacement): boolean {
  if (!attached) return row.deletedAt !== null || row.status === 'failed';
  if (row.status !== 'complete' || row.assetId !== attached.assetId || row.relativePath !== attached.relativePath)
    return false;
  const parent = database
    .select({ deletedAt: asset.deletedAt })
    .from(asset)
    .where(eq(asset.id, attached.assetId))
    .get();
  return parent?.deletedAt != null;
}

/**
 * @param database current transaction
 * @param id file id
 * @returns nothing; throws before writes while a move or paid generation is active
 */
function refuseActiveFile(database: BetterSQLite3Database, id: string): void {
  if (database.select({ fileId: fileMove.fileId }).from(fileMove).where(eq(fileMove.fileId, id)).get()) {
    throw new InvalidOperationError('The file is being moved');
  }
  const generating = database
    .select({ id: job.id })
    .from(job)
    .where(and(eq(job.fileId, id), eq(job.type, IMAGE_GENERATE_JOB), eq(job.status, 'running')))
    .get();
  if (generating) throw new InvalidOperationError(RUNNING_GENERATION_MESSAGE);
}

/**
 * Removes dependents before their file; covers use SET NULL and origins cascade. Only affected orphan tags are checked.
 * @param database current transaction
 * @param id file id
 * @returns nothing
 */
function deleteFileRows(database: BetterSQLite3Database, id: string): void {
  const tags = database.select({ tagId: fileTag.tagId }).from(fileTag).where(eq(fileTag.fileId, id)).all();
  database.delete(fileTag).where(eq(fileTag.fileId, id)).run();
  dropUnusedTags(
    database,
    tags.map((link) => link.tagId),
  );
  database.delete(fileAnalysis).where(eq(fileAnalysis.fileId, id)).run();
  database.delete(fileAnalysisProposal).where(eq(fileAnalysisProposal.fileId, id)).run();
  database.delete(fileCaption).where(eq(fileCaption.fileId, id)).run();
  database.delete(fileCaptionProposal).where(eq(fileCaptionProposal.fileId, id)).run();
  database.delete(job).where(eq(job.fileId, id)).run();
  database.delete(file).where(eq(file.id, id)).run();
}

/**
 * @param database workspace connection
 * @returns committed direct-purge paths in file id order
 */
async function listPurgePaths(database: BetterSQLite3Database): Promise<{ fileId: string; relativePath: string }[]> {
  return database
    .select({ fileId: filePurge.fileId, relativePath: filePurge.relativePath })
    .from(filePurge)
    .where(isNotNull(filePurge.relativePath))
    .orderBy(asc(filePurge.fileId))
    .all()
    .map((row) => ({ fileId: row.fileId, relativePath: row.relativePath! }));
}

/**
 * @param database workspace connection
 * @returns every tombstoned id, ascending; legacy entries have no exact path
 */
async function listPurgedIds(database: BetterSQLite3Database): Promise<string[]> {
  return database
    .select({ id: filePurge.fileId })
    .from(filePurge)
    .orderBy(asc(filePurge.fileId))
    .all()
    .map((row) => row.id);
}

/**
 * @param database workspace connection
 * @param id successfully cleaned file id
 * @returns nothing
 */
async function forgetPurge(database: BetterSQLite3Database, id: string): Promise<void> {
  database.delete(filePurge).where(eq(filePurge.fileId, id)).run();
}
