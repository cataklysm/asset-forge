import { randomUUID } from 'node:crypto';
import { realpath, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative } from 'node:path';
import {
  LOCATION_IN_APP_DATA_MESSAGE,
  LOCATION_IN_WORKSPACE_MESSAGE,
  LOCATION_NOT_WRITABLE_MESSAGE,
} from '@assetforge/contracts';
import { ValidationFailedError } from '@assetforge/core';

/** The folders a directory chosen by the user must stay out of. */
export interface ForbiddenRoots {
  /** The root folder of every registered workspace, the own one included. */
  workspaceRoots: readonly string[];
  /** The app data folder (Electron `userData`). */
  userDataPath: string;
}

/**
 * Checks a folder the user picked: it must exist, lie outside every workspace folder and outside the app data, and
 * be writable. Links and junctions are resolved first.
 *
 * @param candidate the picked folder
 * @param roots the workspace roots and the app data folder
 * @returns the resolved path of the folder
 * @throws ValidationFailedError with a fixed location message when it may not be used
 */
export async function validateDirectoryRule(candidate: string, roots: ForbiddenRoots): Promise<string> {
  const resolved = await realpathOrNull(candidate);
  if (resolved === null) throw new ValidationFailedError(LOCATION_NOT_WRITABLE_MESSAGE);
  for (const root of roots.workspaceRoots) {
    if (isSameOrInside(resolved, await realpathOrSelf(root))) {
      throw new ValidationFailedError(LOCATION_IN_WORKSPACE_MESSAGE);
    }
  }
  if (isSameOrInside(resolved, await realpathOrSelf(roots.userDataPath))) {
    throw new ValidationFailedError(LOCATION_IN_APP_DATA_MESSAGE);
  }
  await probeWritable(resolved);
  return resolved;
}

/**
 * Whether a path is a folder itself or lies inside it, compared by path segments; case-insensitive on Windows.
 *
 * @param path the resolved path
 * @param folder the resolved folder
 * @returns true when `path` is `folder` or below it
 */
export function isSameOrInside(path: string, folder: string): boolean {
  const fold = (value: string) => (process.platform === 'win32' ? value.toLowerCase() : value);
  const between = relative(fold(folder), fold(path));
  if (between === '') return true;
  return !isAbsolute(between) && between !== '..' && !between.startsWith(`..${pathSeparator()}`);
}

/**
 * The separator `path.relative` writes on this platform.
 *
 * @returns `\` on Windows, `/` elsewhere
 */
function pathSeparator(): string {
  return process.platform === 'win32' ? '\\' : '/';
}

/**
 * The resolved path, or null when it cannot be resolved.
 *
 * @param path the path
 * @returns the real path, or null
 */
export async function realpathOrNull(path: string): Promise<string | null> {
  try {
    return await realpath(path);
  } catch {
    return null;
  }
}

/**
 * The resolved path, or the path itself when it cannot be resolved (a root that is offline still counts).
 *
 * @param path the path
 * @returns the real path, or the path
 */
export async function realpathOrSelf(path: string): Promise<string> {
  return (await realpathOrNull(path)) ?? path;
}

/**
 * Writes and removes a probe file.
 *
 * @param folder the resolved folder
 * @returns resolves when both worked
 * @throws ValidationFailedError with `LOCATION_NOT_WRITABLE_MESSAGE` when either failed
 */
async function probeWritable(folder: string): Promise<void> {
  const probe = join(folder, `.assetforge-probe-${randomUUID()}`);
  try {
    await writeFile(probe, '', { flag: 'wx' });
    await rm(probe);
  } catch (error) {
    await rm(probe, { force: true }).catch(() => undefined);
    throw new ValidationFailedError(LOCATION_NOT_WRITABLE_MESSAGE, { cause: error });
  }
}
