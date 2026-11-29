import type { TrashedAsset } from '@assetforge/contracts';
import { ApiError, call } from './api';

// Reads one trashed asset, for a view that must notice when its asset is gone.

/**
 * Reads one asset that is in the trash.
 *
 * @param assetId the asset
 * @returns the asset as it is now, or null when it no longer exists or is no longer in the trash
 */
export async function findTrashedAsset(assetId: string): Promise<TrashedAsset | null> {
  try {
    return await call('assets:getTrashed', { assetId });
  } catch (failure) {
    if (failure instanceof ApiError && failure.code === 'not_found') return null;
    throw failure;
  }
}
