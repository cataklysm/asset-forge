import { join } from 'node:path';
import { EXPORT_FOLDER_GONE_MESSAGE } from '@assetforge/contracts';
import { exportFolderOf, InvalidOperationError, type WorkspaceManager } from '@assetforge/core';
import type { HostActions } from './host-actions.js';
import type { IpcHandlers } from './ipc.js';

// Kept free of Electron imports. The renderer names only the job; the directory and the folder name come from the
// stored job payload, and the folder is opened only while it still exists.

/** What `jobs:showExportFolder` works with. */
export interface ShowExportFolderDependencies {
  /** The workspace manager. */
  manager: WorkspaceManager;
  /** Opens a folder in the file manager. */
  host: Pick<HostActions, 'openFolder'>;
  /** Whether a path is an existing directory; may reject. */
  isDirectory: (path: string) => Promise<boolean>;
}

/**
 * Builds the handler of `jobs:showExportFolder`.
 *
 * @param dependencies the manager, the host action and the directory check
 * @returns the handler
 */
export function createShowExportFolder(
  dependencies: ShowExportFolderDependencies,
): IpcHandlers['jobs:showExportFolder'] {
  return (request) => showFolder(dependencies, request.jobId);
}

/**
 * Opens the folder a succeeded export job wrote.
 *
 * @param dependencies the manager, the host action and the directory check
 * @param jobId the export job
 * @returns an empty answer
 * @throws InvalidOperationError with `EXPORT_FOLDER_GONE_MESSAGE` when the folder is gone or cannot be opened
 */
async function showFolder(dependencies: ShowExportFolderDependencies, jobId: string): Promise<Record<string, never>> {
  const { directory, folderName } = await dependencies.manager.read((session) => exportFolderOf(session, jobId));
  await openExistingFolder(dependencies, join(directory, folderName));
  return {};
}

/**
 * Opens a folder when it exists; neither the system's error nor the path is forwarded.
 *
 * @param dependencies the host action and the directory check
 * @param folder the absolute path of the export folder
 * @throws InvalidOperationError with `EXPORT_FOLDER_GONE_MESSAGE` when the folder is gone or cannot be opened
 */
async function openExistingFolder(dependencies: ShowExportFolderDependencies, folder: string): Promise<void> {
  const exists = await dependencies.isDirectory(folder).catch(() => false);
  if (!exists) throw new InvalidOperationError(EXPORT_FOLDER_GONE_MESSAGE);
  try {
    await dependencies.host.openFolder(folder);
  } catch {
    throw new InvalidOperationError(EXPORT_FOLDER_GONE_MESSAGE);
  }
}
