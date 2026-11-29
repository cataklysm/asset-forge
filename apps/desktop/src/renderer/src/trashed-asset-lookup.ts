import type { TrashedAsset } from '@assetforge/contracts';
import { call } from './api';
import { PAGE_SIZE } from './paged-list';

// Finds one asset among the trashed ones, for a view that must notice when its asset is gone.

/**
 * Reads the trashed assets page by page until the asset is found.
 *
 * @param assetId the asset
 * @returns the asset as it is now, or null when it no longer exists or is no longer in the trash
 */
export async function findTrashedAsset(assetId: string): Promise<TrashedAsset | null> {
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const page = await call('assets:listTrashed', { offset, limit: PAGE_SIZE });
    const found = page.items.find((item) => item.id === assetId);
    if (found !== undefined) return found;
    if (offset + PAGE_SIZE >= page.total || page.items.length === 0) return null;
  }
}
