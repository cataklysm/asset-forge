import { FILE_DOWNLOAD_JOB } from '@assetforge/contracts';
import type { AssetRepository } from '@assetforge/core';
import { eq, sql } from 'drizzle-orm';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import {
  deleteSearchRows,
  hasAttachedFiles,
  hasOpenMoveInto,
  type TrashTransaction,
} from './asset-trash-repository.js';
import { jsonField } from './payload-field.js';
import { asset, assetWorkflow, file } from './schema.js';
import { reindexAsset } from './search-index.js';

// Merging one asset into another: once every file of the source has moved, one transaction hands what the source
// owns to the target and deletes the source. The target keeps its identity; see the merge table of the design.

/** The input of a merge: the asset that goes, the asset that stays and the time. */
type MergeInput = Parameters<AssetRepository['merge']>[0];

/** The answer of a merge. */
type MergeOutcome = Awaited<ReturnType<AssetRepository['merge']>>;

/** The source and the target of a merge inside the transaction. */
type MergePair = { sourceId: string; targetId: string };

/**
 * Moves what the source owns into the target and deletes the source in one transaction.
 *
 * @param database the workspace database
 * @param input the source, the target and the time
 * @returns 'merged', or why nothing was written
 */
export async function mergeAssets(database: BetterSQLite3Database, input: MergeInput): Promise<MergeOutcome> {
  return database.transaction((transaction) => {
    const refusal = mergeRefusal(transaction, input);
    if (refusal !== null) return refusal;
    const pair = { sourceId: input.sourceId, targetId: input.targetId };
    takeDescription(transaction, pair);
    mergeTagLinks(transaction, pair);
    mergeSources(transaction, pair);
    mergeAssignments(transaction, pair);
    mergeRelations(transaction, pair);
    mergeWorkflow(transaction, pair);
    transaction.update(file).set({ trashedAssetId: pair.targetId }).where(eq(file.trashedAssetId, pair.sourceId)).run();
    retargetDownloads(transaction, pair, input.now);
    deleteSearchRows(transaction, pair.sourceId);
    transaction.delete(asset).where(eq(asset.id, pair.sourceId)).run();
    transaction.update(asset).set({ updatedAt: input.now }).where(eq(asset.id, pair.targetId)).run();
    reindexAsset(transaction, pair.targetId);
    return 'merged';
  });
}

/**
 * Why the merge must not write anything.
 *
 * @param transaction the caller's transaction
 * @param input the source and the target
 * @returns the refusal; null when the merge may go ahead
 */
function mergeRefusal(transaction: TrashTransaction, input: MergeInput): Exclude<MergeOutcome, 'merged'> | null {
  if (input.sourceId === input.targetId) return 'missing';
  const isLive = (id: string) => {
    const row = transaction.select({ deletedAt: asset.deletedAt }).from(asset).where(eq(asset.id, id)).get();
    return row !== undefined && row.deletedAt === null;
  };
  if (!isLive(input.sourceId) || !isLive(input.targetId)) return 'missing';
  if (hasAttachedFiles(transaction, input.sourceId)) return 'has_files';
  if (hasOpenMoveInto(transaction, input.sourceId)) return 'open_move';
  return null;
}

/**
 * Gives an empty target description the source's.
 *
 * @param transaction the caller's transaction
 * @param pair the source and the target
 * @returns nothing
 */
function takeDescription(transaction: TrashTransaction, { sourceId, targetId }: MergePair): void {
  transaction.run(sql`
    update asset set description = (select s.description from asset as s where s.id = ${sourceId})
    where id = ${targetId} and description = ''`);
}

/**
 * Moves the source's tag links to the target with set-based statements. Where both carry a tag the target link
 * stays, raised to manual when the source link was manual and dated to the earlier of the two (the rule of the tag
 * merge, `mergeLinks` in `tag-rename.ts`); a link that only moves keeps its origin and createdAt. Every tag keeps a
 * link, so no tag row is left without one.
 *
 * @param transaction the caller's transaction
 * @param pair the source and the target
 * @returns nothing
 */
function mergeTagLinks(transaction: TrashTransaction, { sourceId, targetId }: MergePair): void {
  transaction.run(sql`
    update asset_tag set origin = 'manual'
    where asset_id = ${targetId} and origin = 'ai'
      and tag_id in (select s.tag_id from asset_tag as s where s.asset_id = ${sourceId} and s.origin = 'manual')`);
  transaction.run(sql`
    update asset_tag set created_at = (
      select min(s.created_at) from asset_tag as s where s.asset_id = ${sourceId} and s.tag_id = asset_tag.tag_id)
    where asset_id = ${targetId}
      and created_at > (
        select min(s.created_at) from asset_tag as s where s.asset_id = ${sourceId} and s.tag_id = asset_tag.tag_id)`);
  transaction.run(sql`
    delete from asset_tag
    where asset_id = ${sourceId} and tag_id in (select t.tag_id from asset_tag as t where t.asset_id = ${targetId})`);
  transaction.run(sql`update asset_tag set asset_id = ${targetId} where asset_id = ${sourceId}`);
}

/**
 * Unites the source URLs by URL: a URL both carry keeps the target row dated to the earlier of the two, the others
 * move. The result may exceed the limit per asset; that limit only blocks adding by hand.
 *
 * @param transaction the caller's transaction
 * @param pair the source and the target
 * @returns nothing
 */
function mergeSources(transaction: TrashTransaction, { sourceId, targetId }: MergePair): void {
  transaction.run(sql`
    update asset_source set created_at = (
      select s.created_at from asset_source as s where s.asset_id = ${sourceId} and s.url = asset_source.url)
    where asset_id = ${targetId}
      and created_at > (
        select s.created_at from asset_source as s where s.asset_id = ${sourceId} and s.url = asset_source.url)`);
  transaction.run(sql`
    delete from asset_source
    where asset_id = ${sourceId} and url in (select t.url from asset_source as t where t.asset_id = ${targetId})`);
  transaction.run(sql`update asset_source set asset_id = ${targetId} where asset_id = ${sourceId}`);
}

/**
 * Moves the source's project assignments with their data; where both are in a project the target's assignment
 * stays unchanged and the source's is dropped.
 *
 * @param transaction the caller's transaction
 * @param pair the source and the target
 * @returns nothing
 */
function mergeAssignments(transaction: TrashTransaction, { sourceId, targetId }: MergePair): void {
  transaction.run(sql`
    delete from project_asset
    where asset_id = ${sourceId}
      and project_id in (select t.project_id from project_asset as t where t.asset_id = ${targetId})`);
  transaction.run(sql`update project_asset set asset_id = ${targetId} where asset_id = ${sourceId}`);
}

/**
 * Re-points the source's relations to the target. A relation between the two would point from the target to itself
 * and is dropped, as is one that duplicates an existing relation of the target (same other end and kind).
 *
 * @param transaction the caller's transaction
 * @param pair the source and the target
 * @returns nothing
 */
function mergeRelations(transaction: TrashTransaction, { sourceId, targetId }: MergePair): void {
  transaction.run(sql`
    delete from asset_relation
    where (from_asset_id = ${sourceId} and to_asset_id = ${targetId})
       or (from_asset_id = ${targetId} and to_asset_id = ${sourceId})`);
  transaction.run(sql`
    delete from asset_relation
    where from_asset_id = ${sourceId} and exists (
      select 1 from asset_relation as r
      where r.from_asset_id = ${targetId} and r.to_asset_id = asset_relation.to_asset_id and r.kind = asset_relation.kind)`);
  transaction.run(sql`update asset_relation set from_asset_id = ${targetId} where from_asset_id = ${sourceId}`);
  transaction.run(sql`
    delete from asset_relation
    where to_asset_id = ${sourceId} and exists (
      select 1 from asset_relation as r
      where r.to_asset_id = ${targetId} and r.from_asset_id = asset_relation.from_asset_id and r.kind = asset_relation.kind)`);
  transaction.run(sql`update asset_relation set to_asset_id = ${targetId} where to_asset_id = ${sourceId}`);
}

/**
 * Hands the source's workflow to a target without one; otherwise drops it with its steps and notes.
 *
 * @param transaction the caller's transaction
 * @param pair the source and the target
 * @returns nothing
 */
function mergeWorkflow(transaction: TrashTransaction, { sourceId, targetId }: MergePair): void {
  const targetHasOne =
    transaction
      .select({ id: assetWorkflow.id })
      .from(assetWorkflow)
      .where(eq(assetWorkflow.assetId, targetId))
      .get() !== undefined;
  if (targetHasOne) {
    // The steps go with the workflow through their cascade.
    transaction.delete(assetWorkflow).where(eq(assetWorkflow.assetId, sourceId)).run();
    return;
  }
  transaction.update(assetWorkflow).set({ assetId: targetId }).where(eq(assetWorkflow.assetId, sourceId)).run();
}

/**
 * Rewrites `target.assetId` of the download jobs, payload versions 1 and 2, that target the source and can still
 * run or be retried (`queued`, `retry_wait`, `failed`, `cancelled`), so a retry places the file in the target; a
 * running or finished download is left alone. Only the waiting ones get a new `updated_at`.
 *
 * @param transaction the caller's transaction
 * @param pair the source and the target
 * @param now the new updated_at of the waiting jobs
 * @returns nothing
 */
function retargetDownloads(transaction: TrashTransaction, { sourceId, targetId }: MergePair, now: string): void {
  const field = (path: string) => jsonField(sql`payload`, path);
  transaction.run(sql`
    update job set payload = json_set(payload, '$.target.assetId', ${targetId}),
      updated_at = case when status in ('queued', 'retry_wait') then ${now} else updated_at end
    where type = ${FILE_DOWNLOAD_JOB} and status in ('queued', 'retry_wait', 'failed', 'cancelled')
      and ${field('$.v')} in (1, 2) and ${field('$.target.assetId')} = ${sourceId}`);
}
