import { sql, type SQL } from 'drizzle-orm';
import { qualified } from './qualified.js';
import { asset, file } from './schema.js';

// The live rule for assets: an asset is in the trash while `deleted_at` is set. A file of a trashed asset stays
// attached to it and is hidden everywhere like a trashed file, so every reader of live files carries
// `fileAssetNotTrashed`.

/**
 * The ids of the trashed assets, read once per statement. `unlikely` tells the planner that few assets are trashed,
 * so it reads them through `asset_deleted_at_idx` instead of scanning `asset`.
 *
 * @returns the uncorrelated subquery
 */
export const trashedAssetIds = (): SQL =>
  sql`(select ${qualified(asset, asset.id)} from ${asset} where unlikely(${qualified(asset, asset.deletedAt)} is not null))`;

/**
 * The asset is outside the trash. The unary `+` keeps SQLite from walking `asset_deleted_at_idx` for the live rows,
 * which would cost the gallery its name order index.
 *
 * @param deletedAt the `deleted_at` column of the asset row to test; the table `asset` by default
 * @returns the condition
 */
export const assetIsLive = (deletedAt: SQL = qualified(asset, asset.deletedAt)): SQL => sql`+${deletedAt} is null`;

/**
 * The file has no asset or its asset is outside the trash.
 *
 * @param assetId the `asset_id` column of the file row to test; the table `file` by default
 * @returns the condition
 */
export const fileAssetNotTrashed = (assetId: SQL = qualified(file, file.assetId)): SQL =>
  sql`(${assetId} is null or ${assetId} not in ${trashedAssetIds()})`;

/**
 * The asset with this id is outside the trash, for a row that holds only the id (a link or a member row).
 *
 * @param assetId the asset id column
 * @returns the condition
 */
export const assetIdIsLive = (assetId: SQL): SQL => sql`${assetId} not in ${trashedAssetIds()}`;
