import type { AnalysisTarget, Asset } from '@assetforge/contracts';
import { InvalidOperationError, NotFoundError } from './errors.js';
import type { WorkspaceSession } from './session.js';

/** The refusal of every change to an asset in the trash, and of every use of one of its files. */
export const TRASHED_ASSET_MESSAGE = 'The asset is in the trash';

/**
 * A live asset; the one check every use case on an asset starts with.
 *
 * @param session the open workspace
 * @param assetId the asset
 * @returns the asset
 * @throws `NotFoundError` (`not_found`) for an unknown asset; `InvalidOperationError` (`invalid_operation`,
 *   `TRASHED_ASSET_MESSAGE`) for an asset in the trash
 */
export async function requireAsset(session: WorkspaceSession, assetId: string): Promise<Asset> {
  const asset = await requireStoredAsset(session, assetId);
  if (asset.deletedAt !== null) throw new InvalidOperationError(TRASHED_ASSET_MESSAGE);
  return asset;
}

/**
 * An asset that must exist, in the trash or not: for restore, purge and the placement of a job that was running
 * when the asset went to the trash.
 *
 * @param session the open workspace
 * @param assetId the asset
 * @returns the asset
 * @throws `NotFoundError` (`not_found`) for an unknown asset
 */
export async function requireStoredAsset(session: WorkspaceSession, assetId: string): Promise<Asset> {
  const asset = await session.database.assets.get(assetId);
  if (asset === null) throw new NotFoundError(`Asset ${assetId} does not exist`);
  return asset;
}

/**
 * Refuses an asset in the trash; an unknown asset is no error here, for the use cases where a missing row is not one.
 *
 * @param session the open workspace
 * @param assetId the asset
 * @returns resolves when the asset is live or unknown
 * @throws `InvalidOperationError` (`invalid_operation`, `TRASHED_ASSET_MESSAGE`) for an asset in the trash
 */
export async function refuseTrashedAsset(session: WorkspaceSession, assetId: string): Promise<void> {
  const asset = await session.database.assets.get(assetId);
  if (asset !== null && asset.deletedAt !== null) throw new InvalidOperationError(TRASHED_ASSET_MESSAGE);
}

/**
 * Refuses an analysis or caption target that names an asset in the trash; an unknown asset and every other kind of
 * target pass, and count what they match.
 *
 * @param session the open workspace
 * @param target the target of a preview or a start
 * @returns resolves when the target may be counted or started
 * @throws `InvalidOperationError` (`invalid_operation`, `TRASHED_ASSET_MESSAGE`) for an asset target in the trash
 */
export async function refuseTrashedTarget(session: WorkspaceSession, target: AnalysisTarget): Promise<void> {
  if (target.kind === 'asset') await refuseTrashedAsset(session, target.assetId);
}
