// The texts of the training sets and their export.

/** The navigation entry and the heading of the screen. */
export const TRAINING_SETS_LABEL = 'Training sets';
/** The action that adds the selected files to a set. */
export const ADD_TO_TRAINING_SET_LABEL = 'Add to training set';
/** The action that creates a set. */
export const NEW_TRAINING_SET_LABEL = 'New training set';
/** The action that removes the selected members from a set. */
export const REMOVE_FROM_SET_LABEL = 'Remove from set';
/** The heading of the choice for members without a caption. */
export const FILES_WITHOUT_CAPTION_LABEL = 'Files without a caption';
/** The choice to leave members without a caption out. */
export const SKIP_LABEL = 'Skip';
/** The choice to write an empty text file for members without a caption. */
export const EXPORT_EMPTY_TEXT_LABEL = 'Export with an empty text';
/** Starts the export. */
export const EXPORT_LABEL = 'Export';
/** Opens the folder of a finished export. */
export const SHOW_IN_FOLDER_LABEL = 'Show in folder';
/** The title of the export dialog. */
export const EXPORT_TRAINING_SET_TITLE = 'Export training set';

/** The tooltip of Show in folder. */
export const OPEN_EXPORT_FOLDER_TITLE = 'Open the export folder';
/** The tooltip of Remove from set. */
export const REMOVE_FROM_SET_TITLE = 'Remove the selected files from this training set';
/** The tooltip of Delete on a set. */
export const DELETE_TRAINING_SET_TITLE = 'Delete this training set';

/**
 * The number of training sets a file is in.
 *
 * @param count how many sets
 * @returns the text
 */
export function trainingSetCount(count: number): string {
  return count === 1 ? '1 training set' : `${count} training sets`;
}

/**
 * The number of members of a set.
 *
 * @param count how many members
 * @returns the text
 */
export function memberCount(count: number): string {
  return count === 1 ? '1 file' : `${count} files`;
}

/**
 * What an export would write.
 *
 * @param counts the members written and the members left out
 * @returns the text
 */
export function exportCounts(counts: { exported: number; skipped: number }): string {
  return `${counts.exported} to export, ${counts.skipped} skipped`;
}

/**
 * The result of a finished export, from the job view.
 *
 * @param view the export part of a job view
 * @returns the text; empty when the counts are unknown
 */
export function exportResultText(view: {
  exported: number | null;
  skippedUnavailable: number | null;
  skippedNoCaption: number | null;
}): string {
  if (view.exported === null) return '';
  const skipped = (view.skippedUnavailable ?? 0) + (view.skippedNoCaption ?? 0);
  return `${view.exported} exported, ${skipped} skipped`;
}

/** The accessible name and placeholder of the training set search. */
export const SEARCH_TRAINING_SETS_LABEL = 'Search training sets';
/** The empty list. */
export const NO_TRAINING_SETS_TEXT = 'No training sets';
/** The list of a search without a match. */
export const NO_MATCHING_TRAINING_SETS_TEXT = 'No matching training sets';
/** The empty set. */
export const NO_TRAINING_SET_FILES_TEXT = 'No files in this set';
/** The accessible name of the name field of a set. */
export const TRAINING_SET_NAME_LABEL = 'Name';
/** The accessible name of the description field of a set. */
export const TRAINING_SET_DESCRIPTION_LABEL = 'Description';
/** Creates a set. */
export const CREATE_TRAINING_SET_LABEL = 'Create';
/** Picks the folder of an export. */
export const CHOOSE_FOLDER_LABEL = 'Choose folder';
/** The accessible name of the chosen folder. */
export const EXPORT_FOLDER_LABEL = 'Export folder';
/** The question before a set is deleted. */
export const DELETE_TRAINING_SET_QUESTION = 'Delete this training set?';
/** The tooltip of Export. */
export const EXPORT_TRAINING_SET_TITLE_TOOLTIP = 'Write the images and captions of this set into a folder';
/** The accessible name of the list of sets. */
export const TRAINING_SETS_LIST_LABEL = 'Training sets list';
/** The accessible name of the progress bar of an export. */
export const EXPORT_PROGRESS_LABEL = 'Export progress';

/**
 * The count line of a set: its files and what an export would leave out.
 *
 * @param detail the counts of the set
 * @returns the text
 */
export function setCountsText(detail: { memberCount: number; withoutCaption: number; unavailable: number }): string {
  const parts = [memberCount(detail.memberCount)];
  if (detail.withoutCaption > 0) parts.push(`${detail.withoutCaption} without a caption`);
  if (detail.unavailable > 0) parts.push(`${detail.unavailable} unavailable`);
  return parts.join(', ');
}

/** The tooltip of Add to training set. */
export const ADD_TO_TRAINING_SET_TITLE = 'Add to a training set for the export';
/** The accessible name of the list of matching training sets. */
export const TRAINING_SET_RESULTS_LABEL = 'Training sets found';
/** Shown when no training set matches. */
export const NO_TRAINING_SET_RESULTS = 'No training sets';
/** The accessible name and placeholder of the name of a new training set. */
export const NEW_TRAINING_SET_NAME_LABEL = 'Name of the new training set';
/** The tooltip of the name field of a new training set. */
export const NEW_TRAINING_SET_TITLE = 'Create a training set with this name and add the files to it';
/** The tooltip of a training set link in the details column. */
export const OPEN_TRAINING_SET_TITLE = 'Open this training set';

/**
 * The title of the add dialog.
 *
 * @param count how many files are added
 * @returns the title
 */
export function addToTrainingSetTitle(count: number): string {
  return count === 1 ? 'Add 1 file to a training set' : `Add ${count} files to a training set`;
}

/**
 * The title of the result strip after an add.
 *
 * @param added how many files were added
 * @param failed how many were refused
 * @returns the title
 */
export function addResultTitle(added: number, failed: number): string {
  return `${added} added, ${failed} failed`;
}
