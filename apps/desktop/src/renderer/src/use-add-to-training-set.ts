import { createElement, useState, type ReactNode } from 'react';
import { canCarryCaption, type FileRecord } from '@assetforge/contracts';
import { AddToTrainingSetDialog } from './components/AddToTrainingSetDialog';
import { isReadOnlyFile } from './read-only-file';

// The add-to-training-set action of a screen: which files can be added, and the dialog while it is open.

/** The add action of a screen. */
export interface AddToTrainingSet {
  /** Opens the dialog for the files that can be added; nothing when none can. */
  start(files: readonly FileRecord[]): void;
  /** The dialog while it is open; render it once on the screen. */
  dialog: ReactNode;
  /** Counts the successful adds; a view of a file's sets reloads when it changes. */
  addedToken: number;
}

/**
 * The files a training set can take: complete raster images outside the trash and outside a trashed asset.
 *
 * @param files the files
 * @returns the addable ones, in order
 */
export function addableFiles(files: readonly FileRecord[]): FileRecord[] {
  return files.filter((file) => canCarryCaption(file) && !isReadOnlyFile(file));
}

/**
 * The state of the add dialog of one screen.
 *
 * @returns the start action and the dialog
 */
export function useAddToTrainingSet(): AddToTrainingSet {
  const [files, setFiles] = useState<FileRecord[] | null>(null);
  const [addedToken, setAddedToken] = useState(0);
  const start = (candidates: readonly FileRecord[]) => {
    const addable = addableFiles(candidates);
    if (addable.length > 0) setFiles(addable);
  };
  const dialog =
    files === null
      ? null
      : createElement(AddToTrainingSetDialog, {
          fileIds: files.map((file) => file.id),
          nameOf: (fileId: string) => files.find((file) => file.id === fileId)?.originalName ?? fileId,
          onAdded: (result: { added: number }) => {
            if (result.added > 0) setAddedToken((token) => token + 1);
          },
          onClose: () => setFiles(null),
        });
  return { start, dialog, addedToken };
}
