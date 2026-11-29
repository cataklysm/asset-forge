import { assetCount, fileCount, projectCount } from './counts';

// The texts of the asset trash, the asset merge and the same-name hint.

/** Moves the asset to the trash. */
export const DELETE_ASSET_TITLE = 'Moves the asset and its files to the trash';
/** The accessible name of the progress bar of a merge. */
export const MERGE_PROGRESS_LABEL = 'Merge progress';
/** The accessible name of the progress bar of a purge. */
export const PURGE_PROGRESS_LABEL = 'Purge progress';
/** Opens the merge dialog. */
export const MERGE_INTO_LABEL = 'Merge into…';
export const MERGE_INTO_TITLE = 'Moves the files of this asset into another asset';
export const MERGE_TITLE = 'Cannot be undone';

/**
 * The heading of the merge dialog.
 *
 * @param name the name of the asset that is merged away
 * @returns the heading
 */
export function mergeDialogTitle(name: string): string {
  return `Merge ${name}`;
}

/**
 * What the merge does with the files.
 *
 * @param count the number of files of the source asset
 * @param targetName the name of the chosen target
 * @returns '1 file moves to Oak tree', '3 files move to Oak tree'
 */
export function mergeFilesLine(count: number, targetName: string): string {
  return `${fileCount(count)} ${count === 1 ? 'moves' : 'move'} to ${targetName}`;
}

/** A merge or purge that stopped without a failed file, because a running job kept placing files meanwhile. */
export const NOT_FINISHED_LINE = 'Not finished. Run it again';

/**
 * The partial result of a merge that stopped.
 *
 * @param failed the number of files that could not be moved
 * @returns '1 file could not be moved', '2 files could not be moved'; `NOT_FINISHED_LINE` for none
 */
export function mergeFailedLine(failed: number): string {
  return failed === 0 ? NOT_FINISHED_LINE : `${fileCount(failed)} could not be moved`;
}

/**
 * The partial result of a permanent delete of an asset.
 *
 * @param failed the number of files that could not be deleted
 * @returns '1 file could not be deleted', '2 files could not be deleted'; `NOT_FINISHED_LINE` for none
 */
export function purgeAssetFailedLine(failed: number): string {
  return failed === 0 ? NOT_FINISHED_LINE : `${fileCount(failed)} could not be deleted`;
}

/** The hint under the name of a new asset when a live asset has the same name. */
export const SAME_NAME_HINT = 'An asset with this name already exists';
/** Follows the hint to the existing asset. */
export const SAME_NAME_OPEN_LABEL = 'Open';

/** The tabs of the Trash screen. */
export const TRASH_SECTIONS_LABEL = 'Trash sections';
export const TRASH_FILES_TAB_LABEL = 'Files';
export const TRASH_ASSETS_TAB_LABEL = 'Assets';
/** Shown when no asset is in the trash. */
export const TRASH_ASSETS_EMPTY_TEXT = 'No assets in the trash';
/** The accessible name of the table of trashed assets. */
export const TRASHED_ASSETS_LABEL = 'Assets in the trash';
export const TRASHED_COVER_COLUMN = 'Cover';
export const TRASHED_NAME_COLUMN = 'Name';
export const TRASHED_TYPE_COLUMN = 'Type';
export const TRASHED_FILES_COLUMN = 'Files';
export const TRASHED_DELETED_COLUMN = 'Deleted';
export const TRASHED_ACTIONS_COLUMN = 'Actions';
export const RESTORE_ASSET_TITLE = 'Puts the asset back with its files';
export const PURGE_ASSET_TITLE = 'Removes the asset and its files from disk; asks first';

/**
 * The question of Empty trash naming both counts.
 *
 * @param files the number of files in the trash
 * @param assets the number of assets in the trash
 * @param projects the number of projects in the trash
 * @returns 'Delete 3 files, 2 assets and 1 project permanently?', only the nouns whose count is above zero
 */
export function emptyTrashTitle(files: number, assets: number, projects = 0): string {
  const parts = [
    files > 0 || (assets === 0 && projects === 0) ? fileCount(files) : null,
    assets > 0 ? assetCount(assets) : null,
    projects > 0 ? projectCount(projects) : null,
  ].filter((part) => part !== null);
  const last = parts.pop();
  return `Delete ${(parts.length === 0 ? [last] : [parts.join(', '), last]).join(' and ')} permanently?`;
}

/**
 * The question of deleting one trashed asset for good.
 *
 * @param name the asset's name
 * @returns the question
 */
export function purgeAssetTitle(name: string): string {
  return `Delete ${name} permanently?`;
}
