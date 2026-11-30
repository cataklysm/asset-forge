import type { AssetFileSet } from '@assetforge/contracts';
import { InvalidOperationError, NotFoundError, type FileSetRepository } from '@assetforge/core';
import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { asset, assetFileSet, assetFileSetMember, file } from './schema.js';

/** Statements shared by the connection and a caller's transaction. */
type Reader = Pick<BetterSQLite3Database, 'all' | 'get' | 'select' | 'insert' | 'update' | 'delete'>;

/** Counts only live files still attached to the owning asset. Trash and temporary detachment retain membership.
 * @returns columns shared by the set list and lookup
 */
function setColumns() {
  return sql`s.id, s.asset_id as assetId, s.name, s.created_at as createdAt,
    (select count(*) from asset_file_set_member m join file f on f.id=m.file_id
      where m.set_id=s.id and f.asset_id=s.asset_id and f.deleted_at is null and f.status='complete') as fileCount`;
}

/**
 * @param reader workspace connection or transaction
 * @param setId set id
 * @returns set summary or null
 */
function getSet(reader: Reader, setId: string): AssetFileSet | null {
  return reader.get<AssetFileSet>(sql`select ${setColumns()} from asset_file_set s where s.id=${setId}`) ?? null;
}

/**
 * @param reader workspace connection or transaction
 * @param setId set id
 * @returns a set whose asset is live
 */
function requireSet(reader: Reader, setId: string): AssetFileSet {
  const set = getSet(reader, setId);
  if (set === null) throw new NotFoundError('This file set does not exist');
  const owner = reader.select({ deletedAt: asset.deletedAt }).from(asset).where(eq(asset.id, set.assetId)).get();
  if (owner === undefined || owner.deletedAt !== null) throw new InvalidOperationError('The asset is in the trash');
  return set;
}

/**
 * @param reader caller transaction
 * @param assetId owner
 * @param nameKey normalized name
 * @param exceptId renamed set, if any
 */
function requireUniqueName(reader: Reader, assetId: string, nameKey: string, exceptId = ''): void {
  const existing = reader
    .select({ id: assetFileSet.id })
    .from(assetFileSet)
    .where(and(eq(assetFileSet.assetId, assetId), eq(assetFileSet.nameKey, nameKey), ne(assetFileSet.id, exceptId)))
    .get();
  if (existing !== undefined) throw new InvalidOperationError('A set with this name already exists in this asset');
}

/** Asset-local file sets; member updates stay bounded and atomic.
 * @param database workspace connection
 * @returns repository
 */
export function createFileSetRepository(database: BetterSQLite3Database): FileSetRepository {
  return {
    list: async (assetId) =>
      database.all<AssetFileSet>(sql`select ${setColumns()} from asset_file_set s
      where s.asset_id=${assetId} order by s.name_key, s.id`),
    get: async (setId) => getSet(database, setId),
    create: async (input) =>
      database.transaction((reader) => {
        requireUniqueName(reader, input.assetId, input.nameKey);
        reader
          .insert(assetFileSet)
          .values({ ...input, createdAt: input.now })
          .run();
        return requireSet(reader, input.id);
      }),
    rename: async (setId, name, nameKey) =>
      database.transaction((reader) => {
        const set = requireSet(reader, setId);
        requireUniqueName(reader, set.assetId, nameKey, setId);
        reader.update(assetFileSet).set({ name, nameKey }).where(eq(assetFileSet.id, setId)).run();
        return requireSet(reader, setId);
      }),
    remove: async (setId) => {
      requireSet(database, setId);
      database.delete(assetFileSet).where(eq(assetFileSet.id, setId)).run();
    },
    addFiles: async (setId, fileIds) => addFiles(database, setId, fileIds),
    removeFiles: async (setId, fileIds) => {
      requireSet(database, setId);
      return database
        .delete(assetFileSetMember)
        .where(and(eq(assetFileSetMember.setId, setId), inArray(assetFileSetMember.fileId, [...fileIds])))
        .run().changes;
    },
  };
}

/** Validates the whole batch before writing a membership.
 * @param database workspace connection
 * @param setId destination set
 * @param fileIds bounded, distinct file ids
 * @returns newly added memberships
 */
function addFiles(database: BetterSQLite3Database, setId: string, fileIds: readonly string[]): number {
  return database.transaction((reader) => {
    const set = requireSet(reader, setId);
    const rows = reader
      .select({ id: file.id, assetId: file.assetId, status: file.status, deletedAt: file.deletedAt })
      .from(file)
      .where(inArray(file.id, [...fileIds]))
      .all();
    if (
      rows.length !== fileIds.length ||
      rows.some((row) => row.assetId !== set.assetId || row.status !== 'complete' || row.deletedAt !== null)
    ) {
      throw new InvalidOperationError('Only complete files of this asset can be added to its sets');
    }
    if (fileIds.length === 0) return 0;
    return reader
      .insert(assetFileSetMember)
      .values(fileIds.map((fileId) => ({ setId, fileId })))
      .onConflictDoNothing()
      .run().changes;
  });
}

/** Moves grouping metadata during the asset merge transaction, combining same-name sets without losing members.
 * @param reader merge transaction
 * @param pair source and target assets
 */
export function mergeFileSets(reader: Reader, pair: { sourceId: string; targetId: string }): void {
  const sources = reader
    .select()
    .from(assetFileSet)
    .where(eq(assetFileSet.assetId, pair.sourceId))
    .orderBy(asc(assetFileSet.id))
    .all();
  for (const source of sources) {
    const target = reader
      .select({ id: assetFileSet.id })
      .from(assetFileSet)
      .where(and(eq(assetFileSet.assetId, pair.targetId), eq(assetFileSet.nameKey, source.nameKey)))
      .get();
    if (target === undefined) {
      reader.update(assetFileSet).set({ assetId: pair.targetId }).where(eq(assetFileSet.id, source.id)).run();
    } else {
      reader
        .insert(assetFileSetMember)
        .select(sql`select ${target.id}, file_id from asset_file_set_member where set_id=${source.id} and true`)
        .onConflictDoNothing()
        .run();
      reader.delete(assetFileSet).where(eq(assetFileSet.id, source.id)).run();
    }
  }
}
