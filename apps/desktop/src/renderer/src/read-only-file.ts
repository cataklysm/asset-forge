import type { FileRecord } from '@assetforge/contracts';

/**
 * Whether a file can only be looked at: it is in the file trash, or its asset is in the asset trash.
 *
 * @param file the file
 * @returns true when no change may be offered for it
 */
export function isReadOnlyFile(file: FileRecord): boolean {
  return file.deletedAt !== null || file.assetTrashed;
}
