// The texts of the project trash and of the cancel of a merge or purge.

/** Moves the project to the trash. */
export const DELETE_PROJECT_TITLE = 'Move to the trash';

/** Shown on the projects list when a project turned out to be in the trash or deleted. */
export const PROJECT_GONE_NOTICE = 'This project was moved to the trash or deleted';

/** The tab of the Trash screen with the trashed projects. */
export const TRASH_PROJECTS_TAB_LABEL = 'Projects';
/** Shown when no project is in the trash. */
export const TRASH_PROJECTS_EMPTY_TEXT = 'No projects in the trash';
/** The accessible name of the table of trashed projects. */
export const TRASHED_PROJECTS_LABEL = 'Projects in the trash';
/** The name column of the trashed projects. */
export const TRASHED_PROJECT_NAME_COLUMN = 'Name';
/** The status column. */
export const TRASHED_PROJECT_STATUS_COLUMN = 'Status';
/** The asset count column. */
export const TRASHED_PROJECT_ASSETS_COLUMN = 'Assets';
/** The deletion time column. */
export const TRASHED_PROJECT_DELETED_COLUMN = 'Deleted';
/** The actions column. */
export const TRASHED_PROJECT_ACTIONS_COLUMN = 'Actions';
/** The tooltip of Restore. */
export const RESTORE_PROJECT_TITLE = 'Puts the project back with its assignments';
/** The tooltip of Delete permanently. */
export const PURGE_PROJECT_TITLE = 'Removes the project and its assignments; the assets stay; asks first';

/**
 * The question of deleting one trashed project for good.
 *
 * @param name the project's name
 * @returns the question
 */
export function purgeProjectTitle(name: string): string {
  return `Delete ${name} permanently?`;
}

/** The result line of a merge or purge that a cancel stopped without a failed file. */
export const CANCELLED_LINE = 'Cancelled';

/**
 * The result line of a merge that a cancel stopped.
 *
 * @param moved the number of files that were moved before the stop
 * @returns 'Cancelled after 1 file was moved', 'Cancelled after 3 files were moved'
 */
export function mergeCancelledLine(moved: number): string {
  return `${CANCELLED_LINE} after ${moved} ${moved === 1 ? 'file was' : 'files were'} moved`;
}
