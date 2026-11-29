import { join } from 'node:path';
import { BACKUP_FOLDER_NAME } from '@assetforge/contracts';
import { BackupError, type BackupLocation } from '@assetforge/core';
import {
  isSameOrInside,
  realpathOrNull,
  realpathOrSelf,
  validateDirectoryRule,
  type ForbiddenRoots,
} from './chosen-directory.js';

export { isSameOrInside };

/** What a chosen backup folder is checked against. */
export type LocationContext = ForbiddenRoots;

/**
 * The place the backups of a workspace go to.
 *
 * @param workspace the workspace id and root folder
 * @param chosen the folder the user chose; null for the default place in the workspace folder
 * @returns `<root>/.assetforge/backups`, or `<chosen>/assetforge-backups/<id>`
 */
export function resolveLocation(workspace: { id: string; rootPath: string }, chosen: string | null): BackupLocation {
  if (chosen === null) {
    return { kind: 'workspace', directory: join(workspace.rootPath, '.assetforge', 'backups'), chosenPath: null };
  }
  return { kind: 'chosen', directory: join(chosen, BACKUP_FOLDER_NAME, workspace.id), chosenPath: chosen };
}

/**
 * Checks a folder the user picked as the backup place: it must exist, lie outside every workspace folder and outside
 * the app data, and be writable. Links and junctions are resolved first.
 *
 * @param candidate the picked folder
 * @param context the workspace roots and the app data folder
 * @returns resolves when the folder may be used
 * @throws ValidationFailedError with a fixed location message when it may not
 */
export async function validateChosenDirectory(candidate: string, context: LocationContext): Promise<void> {
  await validateDirectoryRule(candidate, context);
}

/**
 * Checks the backup directory itself right before it is written to or deleted from: folders below a chosen folder
 * (or the default place) may be links or junctions too. Resolved, it must lie outside every workspace folder and the
 * app data; the default place may lie in the folder of its own workspace (and in a folder holding that one).
 *
 * @param directory the backup directory; it must exist
 * @param ownRoot the root folder of the workspace for the default place; null for a chosen place
 * @param context the workspace roots and the app data folder
 * @returns resolves when the directory may be used
 * @throws BackupError `backup_location_unreachable` when it cannot be resolved or leads into a forbidden folder
 */
export async function requireSafeBackupDirectory(
  directory: string,
  ownRoot: string | null,
  context: LocationContext,
): Promise<void> {
  const resolved = await realpathOrNull(directory);
  if (resolved === null) throw new BackupError('backup_location_unreachable');
  const own = ownRoot === null ? null : await realpathOrSelf(ownRoot);
  for (const root of context.workspaceRoots) {
    const real = await realpathOrSelf(root);
    if (own !== null && isSameOrInside(own, real)) continue;
    if (isSameOrInside(resolved, real)) throw new BackupError('backup_location_unreachable');
  }
  if (isSameOrInside(resolved, await realpathOrSelf(context.userDataPath))) {
    throw new BackupError('backup_location_unreachable');
  }
}
