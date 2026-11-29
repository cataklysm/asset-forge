import type { Asset, TrashedAsset, TrashedAssetList } from '@assetforge/contracts';
import type { AssetRepository } from '@assetforge/core';
import { and, asc, count, desc, eq, isNotNull, isNull, ne, sql, type SQL } from 'drizzle-orm';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { outerAssetId } from './asset-filters.js';
import { toAsset } from './asset-rows.js';
import { automaticCovers } from './asset-summaries.js';
import { qualified } from './qualified.js';
import {
  asset,
  assetRelation,
  assetSearchMap,
  assetSource,
  assetTag,
  assetWorkflow,
  file,
  fileMove,
  projectAsset,
} from './schema.js';
import { reindexAsset } from './search-index.js';
import { dropUnusedTags } from './tag-links.js';

// The asset trash: moving an asset to the trash and back, deleting it for good, listing the trash and the live
// assets of one name. A trashed asset keeps every row it owns; only its search rows go while it is in the trash.

/** What the trash writes need of a database or transaction handle. */
export type TrashTransaction = Pick<
  BetterSQLite3Database,
  'select' | 'insert' | 'update' | 'delete' | 'run' | 'all' | 'get'
>;

/** The answer of a purge. */
type PurgeOutcome = Awaited<ReturnType<AssetRepository['purge']>>;

/**
 * Deletes the asset's row in `asset_search` and its `asset_search_map` row together; no-op without them.
 *
 * @param transaction the caller's transaction
 * @param assetId the asset
 * @returns nothing
 */
export function deleteSearchRows(transaction: TrashTransaction, assetId: string): void {
  const mapped = transaction
    .select({ rowid: assetSearchMap.rowid })
    .from(assetSearchMap)
    .where(eq(assetSearchMap.assetId, assetId))
    .get();
  if (!mapped) return;
  transaction.run(sql`delete from asset_search where rowid = ${mapped.rowid}`);
  transaction.delete(assetSearchMap).where(eq(assetSearchMap.rowid, mapped.rowid)).run();
}

/**
 * Whether a file row is attached to the asset, in any status.
 *
 * @param reader the caller's transaction
 * @param assetId the asset
 * @returns true while one is
 */
export function hasAttachedFiles(reader: Pick<BetterSQLite3Database, 'select'>, assetId: string): boolean {
  return reader.select({ id: file.id }).from(file).where(eq(file.assetId, assetId)).limit(1).get() !== undefined;
}

/**
 * Whether an open file move targets the asset.
 *
 * @param reader the caller's transaction
 * @param assetId the asset
 * @returns true while one does
 */
export function hasOpenMoveInto(reader: Pick<BetterSQLite3Database, 'select'>, assetId: string): boolean {
  return (
    reader.select({ id: fileMove.fileId }).from(fileMove).where(eq(fileMove.targetAssetId, assetId)).limit(1).get() !==
    undefined
  );
}

/**
 * Sets `deleted_at` of a live asset and deletes its search rows in one transaction.
 *
 * @param database the workspace database
 * @param id the asset
 * @param deletedAt the time of the deletion
 * @returns false, writing nothing, for an unknown or already trashed asset
 */
export async function trashAsset(database: BetterSQLite3Database, id: string, deletedAt: string): Promise<boolean> {
  return database.transaction((transaction) => {
    const changed = transaction
      .update(asset)
      .set({ deletedAt })
      .where(and(eq(asset.id, id), isNull(asset.deletedAt)))
      .run().changes;
    if (changed === 0) return false;
    deleteSearchRows(transaction, id);
    return true;
  });
}

/**
 * Clears `deleted_at` of a trashed asset, sets its updated_at and writes its search row in one transaction.
 *
 * @param database the workspace database
 * @param id the asset
 * @param updatedAt the asset's new updated_at
 * @returns the asset; null for an unknown or live asset
 */
export async function restoreAsset(
  database: BetterSQLite3Database,
  id: string,
  updatedAt: string,
): Promise<Asset | null> {
  return database.transaction((transaction) => {
    const row = transaction
      .update(asset)
      .set({ deletedAt: null, updatedAt })
      .where(and(eq(asset.id, id), isNotNull(asset.deletedAt)))
      .returning()
      .get();
    if (!row) return null;
    // After `deleted_at` is cleared, so the asset counts as live for the index.
    reindexAsset(transaction, id);
    return toAsset(row);
  });
}

/**
 * Deletes a trashed asset without files with everything it owns in one transaction.
 *
 * @param database the workspace database
 * @param id the asset
 * @returns 'purged', or why nothing was written
 */
export async function purgeAsset(database: BetterSQLite3Database, id: string): Promise<PurgeOutcome> {
  return database.transaction((transaction) => {
    const row = transaction.select({ deletedAt: asset.deletedAt }).from(asset).where(eq(asset.id, id)).get();
    if (!row) return 'missing';
    if (row.deletedAt === null) return 'not_trashed';
    if (hasAttachedFiles(transaction, id)) return 'has_files';
    if (hasOpenMoveInto(transaction, id)) return 'open_move';
    deleteOwnedRows(transaction, id);
    // `file.trashed_asset_id` is set null by its foreign key.
    transaction.delete(asset).where(eq(asset.id, id)).run();
    return 'purged';
  });
}

/**
 * Deletes the rows that belong to the asset: tag links (then the tags left without links), sources, relations in
 * both directions, project assignments, the workflow with its steps and the search rows.
 *
 * @param transaction the caller's transaction
 * @param assetId the asset
 * @returns nothing
 */
function deleteOwnedRows(transaction: TrashTransaction, assetId: string): void {
  const tagIds = transaction
    .select({ tagId: assetTag.tagId })
    .from(assetTag)
    .where(eq(assetTag.assetId, assetId))
    .all()
    .map((link) => link.tagId);
  transaction.delete(assetTag).where(eq(assetTag.assetId, assetId)).run();
  dropUnusedTags(transaction, tagIds);
  transaction.delete(assetSource).where(eq(assetSource.assetId, assetId)).run();
  transaction
    .delete(assetRelation)
    .where(sql`${assetRelation.fromAssetId} = ${assetId} or ${assetRelation.toAssetId} = ${assetId}`)
    .run();
  transaction.delete(projectAsset).where(eq(projectAsset.assetId, assetId)).run();
  // The steps go with the workflow through their cascade.
  transaction.delete(assetWorkflow).where(eq(assetWorkflow.assetId, assetId)).run();
  deleteSearchRows(transaction, assetId);
}

/** What the trash selection needs of a database or transaction handle. */
type TrashedSelection = Pick<BetterSQLite3Database, 'select'>;

/**
 * The trashed assets that match a condition, newest deletion first, ties by id, with file count and effective cover.
 * The one row mapping of the list and the single read.
 *
 * @param reader the open transaction or the database
 * @param condition the extra condition on the asset row; the asset must be in the trash in any case
 * @param page the offset and the limit
 * @returns the assets
 */
function selectTrashed(
  reader: TrashedSelection,
  condition: SQL | undefined,
  page: { offset: number; limit: number },
): TrashedAsset[] {
  const rows = reader
    .select({
      id: asset.id,
      name: asset.name,
      typeId: asset.typeId,
      deletedAt: sql<string>`${asset.deletedAt}`,
      fileCount: sql<number>`(select count(*) from ${file} where ${qualified(file, file.assetId)} = ${outerAssetId} and ${qualified(file, file.status)} = 'complete' and ${qualified(file, file.deletedAt)} is null)`,
      chosenCover: asset.coverFileId,
    })
    .from(asset)
    .where(and(isNotNull(asset.deletedAt), condition))
    .orderBy(desc(asset.deletedAt), asc(asset.id))
    .limit(page.limit)
    .offset(page.offset)
    .all();
  const automatic = automaticCovers(
    reader,
    rows.filter((row) => row.chosenCover === null).map((row) => row.id),
  );
  return rows.map(({ chosenCover, ...row }) => ({
    ...row,
    coverFileId: chosenCover ?? automatic.get(row.id) ?? null,
  }));
}

/**
 * One page of the trashed assets, newest deletion first, ties by id, with file count and effective cover.
 *
 * @param database the workspace database
 * @param page the offset and the limit
 * @returns the page and the total
 */
export async function listTrashedAssets(
  database: BetterSQLite3Database,
  page: { offset: number; limit: number },
): Promise<TrashedAssetList> {
  return database.transaction(
    (transaction) => ({ items: selectTrashed(transaction, undefined, page), total: countTrashedIn(transaction) }),
    { behavior: 'deferred' },
  );
}

/**
 * One trashed asset, read exactly like an item of the list.
 *
 * @param database the workspace database
 * @param id the asset
 * @returns the asset, or null when it is unknown or not in the trash
 */
export async function getTrashedAsset(database: BetterSQLite3Database, id: string): Promise<TrashedAsset | null> {
  return selectTrashed(database, eq(asset.id, id), { offset: 0, limit: 1 })[0] ?? null;
}

/**
 * The number of trashed assets inside an open read.
 *
 * @param reader the open transaction or the database
 * @returns the count
 */
function countTrashedIn(reader: Pick<BetterSQLite3Database, 'select'>): number {
  return reader.select({ n: count() }).from(asset).where(isNotNull(asset.deletedAt)).get()?.n ?? 0;
}

/**
 * The number of trashed assets.
 *
 * @param database the workspace database
 * @returns the count
 */
export async function countTrashedAssets(database: BetterSQLite3Database): Promise<number> {
  return countTrashedIn(database);
}

/**
 * The ids of every trashed asset.
 *
 * @param database the workspace database
 * @returns the ids, newest deletion first
 */
export async function listTrashedAssetIds(database: BetterSQLite3Database): Promise<string[]> {
  return database
    .select({ id: asset.id })
    .from(asset)
    .where(isNotNull(asset.deletedAt))
    .orderBy(desc(asset.deletedAt), asc(asset.id))
    .all()
    .map((row) => row.id);
}

/**
 * Live assets whose name equals the trimmed input regardless of case and diacritics (`af_fold`, the search's folding).
 * No index covers the folded name, so this scans the asset table; it serves the same-name hint only.
 *
 * @param database the workspace database
 * @param name the typed name
 * @param limit the most matches to answer
 * @param excludeId an asset to leave out, the one being renamed
 * @returns the matches, by name then id
 */
export async function findAssetsByName(
  database: BetterSQLite3Database,
  name: string,
  limit: number,
  excludeId?: string,
): Promise<{ id: string; name: string }[]> {
  const trimmed = name.trim();
  if (trimmed === '') return [];
  return (
    database
      .select({ id: asset.id, name: asset.name })
      .from(asset)
      // Folded like the search, so umlauts and accents match too; a scan, which a hint can afford.
      .where(
        and(
          sql`af_fold(${asset.name}) = af_fold(${trimmed})`,
          isNull(asset.deletedAt),
          excludeId === undefined ? undefined : ne(asset.id, excludeId),
        ),
      )
      .orderBy(sql`lower(${asset.name})`, asc(asset.id))
      .limit(limit)
      .all()
  );
}

/**
 * The ids of every file row attached to the asset, in any status, oldest import first.
 *
 * @param database the workspace database
 * @param assetId the asset
 * @returns the file ids
 */
export async function listFileIdsOfAsset(database: BetterSQLite3Database, assetId: string): Promise<string[]> {
  return database
    .select({ id: file.id })
    .from(file)
    .where(eq(file.assetId, assetId))
    .orderBy(asc(file.importedAt), asc(file.id))
    .all()
    .map((row) => row.id);
}
