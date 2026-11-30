import { assetCount, fileCount, projectCount } from './counts';

/** The trash: its navigation entry, the Delete, Restore and permanent delete actions and their confirmation. */
export const TRASH_LABEL = 'Trash';
export const DELETE_LABEL = 'Delete';
export const DELETE_TITLE = 'Moves the file to the trash';
export const DELETE_SELECTION_TITLE = 'Moves the files to the trash';
export const RESTORE_LABEL = 'Restore';
export const RESTORE_TITLE = 'Puts the file back where it was';
export const RESTORE_SELECTION_TITLE = 'Puts the files back where they were';
export const PURGE_LABEL = 'Delete permanently';
export const PURGE_TITLE = 'Removes the file from disk; asks first';
export const PURGE_SELECTION_TITLE = 'Removes the files from disk; asks first';
export const EMPTY_TRASH_LABEL = 'Empty trash';
export const EMPTY_TRASH_TITLE =
  'Permanently removes all deleted files, assets and projects, including their files; asks first';

/** The origin of a trashed file that came from the inbox. */
export const INBOX_LABEL = 'Inbox';
/** The Trash screen. */
export const TRASH_EMPTY_TEXT = 'Trash is empty';
export const DELETED_LABEL = 'Deleted';
export const ORIGIN_LABEL = 'Origin';

/**
 * 'Delete 1 file permanently?' / 'Delete 12 files permanently?'.
 *
 * @param count the number of files to purge
 * @returns the title of the purge confirmation
 */
export function purgeConfirmTitle(count: number): string {
  return `Delete ${fileCount(count)} permanently?`;
}

/**
 * The accessible name of the trash navigation entry with its counts: 'Trash, 3 files' or 'Trash, 3 files, 2 assets'.
 *
 * @param count the number of files in the trash
 * @param assets the number of assets in the trash
 * @param projects the number of projects in the trash
 * @returns the accessible name
 */
export function trashNavLabel(count: number, assets = 0, projects = 0): string {
  const files = count > 0 || (assets === 0 && projects === 0) ? `, ${fileCount(count)}` : '';
  const assetPart = assets > 0 ? `, ${assetCount(assets)}` : '';
  return `${TRASH_LABEL}${files}${assetPart}${projects > 0 ? `, ${projectCount(projects)}` : ''}`;
}

/**
 * The toast after a background delete: 'Inbox: 12 files deleted', with the failures and a stop appended.
 *
 * @param outcome where the delete started, how many files went, how many failed with the first failure's message,
 * and the error that stopped it (null when it ran to the end)
 * @returns the toast's text
 */
export function backgroundDeleteMessage(outcome: {
  place: string;
  deleted: number;
  failed: number;
  firstFailure: string | null;
  stopped: string | null;
}): string {
  const parts = [`${outcome.place}: ${fileCount(outcome.deleted)} deleted`];
  if (outcome.failed > 0) parts.push(`${outcome.failed} failed (${outcome.firstFailure ?? ''})`);
  if (outcome.stopped !== null) parts.push(`stopped: ${outcome.stopped}`);
  return parts.join(', ');
}

/**
 * The tooltip of that toast.
 *
 * @param place where the delete started
 * @returns 'Opens Inbox'
 */
export const backgroundDeleteTitle = (place: string) => `Opens ${place}`;

/**
 * The toast after emptying the trash: 'Trash emptied: 6 deleted, 1 failed (<message>)', 'Trash emptying cancelled:
 * 3 deleted', 'Trash emptying stopped: 3 deleted, <reason>' or, when a stop came before anything was deleted,
 * 'Trash not emptied: <reason>'.
 *
 * @param outcome how many items went, how many failed with the first failure's message, whether it was cancelled, and
 * the error that stopped it (null when it ran to the end or was cancelled)
 * @returns the toast's text
 */
export function emptyTrashMessage(outcome: {
  purged: number;
  failed: number;
  firstFailure: string | null;
  cancelled: boolean;
  stopped: string | null;
}): string {
  if (outcome.stopped !== null && outcome.purged === 0 && outcome.failed === 0) {
    return `Trash not emptied: ${outcome.stopped}`;
  }
  let head = 'Trash emptied';
  if (outcome.stopped !== null) head = 'Trash emptying stopped';
  else if (outcome.cancelled) head = 'Trash emptying cancelled';
  const parts = [`${head}: ${outcome.purged} deleted`];
  if (outcome.failed > 0) parts.push(`${outcome.failed} failed (${outcome.firstFailure ?? ''})`);
  if (outcome.stopped !== null) parts.push(outcome.stopped);
  return parts.join(', ');
}

/** The label beside the progress of a running empty. */
export const EMPTYING_TRASH_LABEL = 'Emptying the trash';
/** The tooltip of its Cancel. */
export const CANCEL_EMPTY_TITLE = 'Stops after the current step; what is deleted stays deleted';
/** The tooltip of those toasts. */
export const EMPTY_TRASH_TOAST_TITLE = 'Opens the trash';
