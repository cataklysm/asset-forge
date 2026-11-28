import type { SetStateAction } from 'react';
import type { FileRecord } from '@assetforge/contracts';
import { call, describeError } from '../api';
import { batchResult, type BatchResult } from '../components/ResultStrip';
import type { ExclusiveGuard } from '../hooks/useExclusiveGuard';
import { dropSelected, refreshSelected, type FileSelection } from '../selection';
import { runFileBatch, throwFirst } from '../trash-actions';

// The actions of the gallery's file view on one file or on the selection: delete and the shared tags.

/** What the actions read and change. */
export interface GalleryFileActionDependencies {
  /** One delete at a time, for a single file and the selection alike. */
  acting: ExclusiveGuard;
  /** Changes the kept selection. */
  setSelection(change: SetStateAction<FileSelection>): void;
  /** Reloads the file list where it is. */
  reload(): void;
  /** Reads the trash count again. */
  refreshTrash(): void;
  /** Shows the outcome of a batch; null hides it. */
  setResult(result: BatchResult | null): void;
  /** Shows an error; null hides it. */
  setError(message: string | null): void;
}

/**
 * Files that went to the trash: out of the selection, the list reloads and the trash count follows.
 *
 * @param dependencies the selection, the reload and the trash count
 * @param ids the files that went
 */
function trashed(dependencies: GalleryFileActionDependencies, ids: readonly string[]): void {
  dependencies.setSelection((current) => dropSelected(current, ids));
  dependencies.reload();
  dependencies.refreshTrash();
}

/**
 * Sends one file to the trash; a failure rejects.
 *
 * @param dependencies the selection, the reload and the trash count
 * @param file the file
 * @returns settles when done
 */
async function sendToTrash(dependencies: GalleryFileActionDependencies, file: FileRecord): Promise<void> {
  const { firstError } = await runFileBatch('files:trashMany', [file]);
  throwFirst(firstError);
  trashed(dependencies, [file.id]);
}

/**
 * One file to the trash (menu, dialog), behind the shared guard. A failure rejects for the caller to show.
 *
 * @param dependencies the guard, the selection, the reload and the trash count
 * @param file the file
 * @returns settles when done; rejects with the failure
 */
export function trashOne(dependencies: GalleryFileActionDependencies, file: FileRecord): Promise<void> {
  return dependencies.acting.run(() => sendToTrash(dependencies, file));
}

/**
 * Sends files to the trash and shows the outcome; a failure of the whole call is shown as an error.
 *
 * @param dependencies the selection, the reload, the trash count and the strips
 * @param files the files
 * @returns settles when done; never rejects
 */
async function sendAllToTrash(dependencies: GalleryFileActionDependencies, files: FileRecord[]): Promise<void> {
  try {
    const { doneIds, failures } = await runFileBatch('files:trashMany', files);
    dependencies.setResult(batchResult(doneIds.length, 'deleted', failures));
    trashed(dependencies, doneIds);
  } catch (caught) {
    dependencies.setError(describeError(caught));
  }
}

/**
 * All selected files to the trash, not only the eligible ones; one batch at a time.
 *
 * @param dependencies the guard, the selection, the reload, the trash count and the strips
 * @param selection the current selection
 * @returns settles when done
 */
export function trashSelected(dependencies: GalleryFileActionDependencies, selection: FileSelection): Promise<void> {
  const files = [...selection.selected.values()];
  if (files.length === 0) return Promise.resolve();
  return dependencies.acting.run(() => sendAllToTrash(dependencies, files), {
    onStart: () => dependencies.setError(null),
  });
}

/**
 * Adds or removes a tag on the eligible selected files; the selection shows the answer and the list reloads.
 *
 * @param dependencies the selection and the reload
 * @param fileIds the eligible selected files
 * @param channel add or remove
 * @param name the tag
 * @returns settles when done; rejects with the failure for the tag row to show
 */
export async function changeSelectedTags(
  dependencies: Pick<GalleryFileActionDependencies, 'setSelection' | 'reload'>,
  fileIds: string[],
  channel: 'files:addTagMany' | 'files:removeTagMany',
  name: string,
): Promise<void> {
  const { items } = await call(channel, { fileIds, name });
  dependencies.setSelection((current) => refreshSelected(current, items));
  dependencies.reload();
}

/**
 * A changed record: the selection shows it and the list reloads.
 *
 * @param dependencies the selection and the reload
 * @param file the changed record
 */
export function fileRecordChanged(
  dependencies: Pick<GalleryFileActionDependencies, 'setSelection' | 'reload'>,
  file: FileRecord,
): void {
  dependencies.setSelection((current) => refreshSelected(current, [file]));
  dependencies.reload();
}
