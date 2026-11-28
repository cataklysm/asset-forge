import { readdir, rename, rm } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { REPLACED_KEEP_COUNT } from '@assetforge/contracts';
import { BackupError } from '@assetforge/core';
import { SIDE_FILE_SUFFIXES } from './database-snapshot.js';

/**
 * Puts a staged copy in place of a workspace database. The current database is moved aside with its side files as
 * `<database file name>.replaced-<yyyymmddThhmmssZ>` (plus `-2`, `-3`, ... when that stamp is taken) and the same
 * suffix, so it is never lost; once the restored database opened, the newest `REPLACED_KEEP_COUNT` sets are kept.
 * Every move puts the side files first and the main file last, so a main file at the live name always has its side
 * files beside it; a swap cut off by a crash leaves the live name empty, and `recoverReplacedDatabase` moves the
 * newest set back.
 */

/** The file operations the swap uses; tests inject failing ones. */
export interface SwapFileSystem {
  /**
   * Renames a file.
   *
   * @param from the current path
   * @param to the new path
   * @returns resolves once renamed
   */
  rename(from: string, to: string): Promise<void>;
  /**
   * Removes a file; a missing file is not an error. The real removal when left out.
   *
   * @param path the file
   * @returns resolves once the file is gone
   */
  remove?(path: string): Promise<void>;
}

/** The order the files of a database are moved and removed in: side files first, the main file last. */
const MOVE_ORDER = ['-journal', '-wal', '-shm', ''] as const;

/**
 * Removes a file through the injected removal, or the real one.
 *
 * @param fileSystem the file operations
 * @param path the file
 * @returns resolves once the file is gone
 */
async function removeFile(fileSystem: SwapFileSystem, path: string): Promise<void> {
  if (fileSystem.remove) await fileSystem.remove(path);
  else await rm(path, { force: true });
}

/** One set of replaced files: its name without suffix and what it sorts by. */
interface ReplacedSet {
  /** The name of the main file of the set. */
  name: string;
  /** The stamp of the name. */
  stamp: string;
  /** The counter of the name; 1 when it has none. */
  counter: number;
}

/**
 * The stamp of a replaced name.
 *
 * @param at the time
 * @returns `yyyymmddThhmmssZ` in UTC
 */
function replacedStamp(at: Date): string {
  return `${at
    .toISOString()
    .replace(/\.\d{3}Z$/, '')
    .replace(/[-:]/g, '')}Z`;
}

/**
 * The name a replaced database gets.
 *
 * @param at the time of the replacement
 * @param databaseFileName the database file name without directory
 * @returns `<database file name>.replaced-<yyyymmddThhmmssZ>`
 */
export function replacedName(at: Date, databaseFileName = 'assetforge.sqlite'): string {
  return `${databaseFileName}.replaced-${replacedStamp(at)}`;
}

/**
 * The pattern of the replaced files of one database file, side files included.
 *
 * @param databaseFileName the database file name without directory
 * @returns a pattern with the stamp, the optional counter and the optional side file suffix as groups
 */
export function replacedPattern(databaseFileName: string): RegExp {
  const escaped = databaseFileName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${escaped}\\.replaced-(\\d{8}T\\d{6}Z)(?:-(\\d+))?(-journal|-wal|-shm)?$`);
}

/**
 * Moves the current database with its side files aside and renames the staged copy to the live name. No connection
 * may be open on either. The staged copy has no side files (the check put it in journal mode DELETE). Any failure
 * moves back what was moved, so the original database stays in place.
 *
 * @param databaseFilePath the live database file
 * @param stagedPath the checked copy in the same directory
 * @param now the time of the replacement
 * @param fileSystem the rename to use; the real one by default
 * @returns the name of the replaced set this install created, once the copy is the live database; null when there was
 *   nothing to move aside. Old sets are not pruned here: `pruneReplaced` runs once the restored database opened.
 * @throws BackupError `backup_failed` when a rename failed
 */
export async function installDatabase(
  databaseFilePath: string,
  stagedPath: string,
  now: Date,
  fileSystem: SwapFileSystem = { rename },
): Promise<string | null> {
  const targetName = await freeReplacedName(databaseFilePath, now);
  const target = join(dirname(databaseFilePath), targetName);
  const moved = await moveAside(databaseFilePath, target, fileSystem);
  try {
    await fileSystem.rename(stagedPath, databaseFilePath);
  } catch (error) {
    await moveBack(databaseFilePath, target, moved, fileSystem);
    throw new BackupError('backup_failed', { cause: error });
  }
  return moved.length > 0 ? targetName : null;
}

/**
 * Undoes an install: removes the installed database with its side files and renames the set the install moved aside
 * back to the live names, both side files first and the main file last. It stops at the first failure: a failed
 * removal keeps the installed main file and the set, and a failed rename leaves the main file in the set, so a main
 * file at the live name never lacks a side file of its own and `recoverReplacedDatabase` can finish the move later. No
 * connection may be open on the database. A missing file is not an error, so a second call does nothing; no other
 * replaced set is touched.
 *
 * @param databaseFilePath the live database file
 * @param replacedSetName the name of the set the install created; null when it replaced nothing
 * @param fileSystem the file operations to use; the real ones by default
 * @returns resolves once the original database is back, or no database is left when there was none
 * @throws BackupError `backup_failed` when a file could not be removed or renamed for another reason than being gone
 */
export async function revertInstall(
  databaseFilePath: string,
  replacedSetName: string | null,
  fileSystem: SwapFileSystem = { rename },
): Promise<void> {
  try {
    for (const suffix of MOVE_ORDER) await removeFile(fileSystem, databaseFilePath + suffix);
  } catch (error) {
    throw new BackupError('backup_failed', { cause: error });
  }
  if (replacedSetName === null) return;
  const target = join(dirname(databaseFilePath), replacedSetName);
  for (const suffix of MOVE_ORDER) {
    try {
      await fileSystem.rename(target + suffix, databaseFilePath + suffix);
    } catch (error) {
      if (!isMissing(error)) throw new BackupError('backup_failed', { cause: error });
    }
  }
}

/**
 * Undoes a swap that a crash cut off: when the live database file is missing and a replaced set with its main file
 * exists, the newest such set is moved back to the live names, side files first and the main file last. A side file
 * at the live name that the set does not replace is removed first, so the database never comes back beside a foreign
 * side file. All or nothing for the set: a failed rename moves the moved files back to the set. No install may run at
 * the same time; the caller serialises it with every install and revert.
 *
 * @param databaseFilePath the live database file
 * @param fileSystem the file operations to use; the real ones by default
 * @returns true when a set was moved back; false when the live file exists or no set has a main file
 * @throws BackupError `backup_failed` when a foreign side file could not be removed or a rename failed; the set keeps
 *   its name then
 */
export async function recoverReplacedDatabase(
  databaseFilePath: string,
  fileSystem: SwapFileSystem = { rename },
): Promise<boolean> {
  const directory = dirname(databaseFilePath);
  const names = await namesIn(directory);
  const databaseFileName = basename(databaseFilePath);
  if (names.includes(databaseFileName)) return false;
  const newest = replacedSets(databaseFileName, names).find((set) => names.includes(set.name));
  if (newest === undefined) return false;
  await removeForeignSideFiles(databaseFilePath, newest.name, names, fileSystem);
  await moveAside(join(directory, newest.name), databaseFilePath, fileSystem);
  return true;
}

/**
 * Removes the side files at the live name whose suffix the set to move back does not have.
 *
 * @param databaseFilePath the live database file
 * @param setName the name of the set's main file
 * @param names the names in the directory
 * @param fileSystem the file operations to use
 * @returns resolves once every foreign side file is gone
 * @throws BackupError `backup_failed` when one could not be removed; nothing of the set is moved then
 */
async function removeForeignSideFiles(
  databaseFilePath: string,
  setName: string,
  names: string[],
  fileSystem: SwapFileSystem,
): Promise<void> {
  const databaseFileName = basename(databaseFilePath);
  for (const suffix of SIDE_FILE_SUFFIXES) {
    if (!names.includes(databaseFileName + suffix) || names.includes(setName + suffix)) continue;
    try {
      await removeFile(fileSystem, databaseFilePath + suffix);
    } catch (error) {
      throw new BackupError('backup_failed', { cause: error });
    }
  }
}

/**
 * Whether a file operation failed because the file is gone.
 *
 * @param error the failure
 * @returns true for `ENOENT`
 */
function isMissing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | null)?.code === 'ENOENT';
}

/**
 * Moves the existing files of one database name to another in the same directory, side files first and the main file
 * last: the live database aside, or a replaced set back. A failure moves the moved ones back.
 *
 * @param sourcePath the main file of the names to move
 * @param targetPath the main file of the names to move to
 * @param fileSystem the rename to use
 * @returns the suffixes that were moved
 * @throws BackupError `backup_failed` when a rename failed; nothing is moved then
 */
async function moveAside(sourcePath: string, targetPath: string, fileSystem: SwapFileSystem): Promise<string[]> {
  const present = new Set(await namesIn(dirname(sourcePath)));
  const moved: string[] = [];
  for (const suffix of MOVE_ORDER) {
    if (!present.has(basename(sourcePath) + suffix)) continue;
    try {
      await fileSystem.rename(sourcePath + suffix, targetPath + suffix);
      moved.push(suffix);
    } catch (error) {
      await moveBack(sourcePath, targetPath, moved, fileSystem);
      throw new BackupError('backup_failed', { cause: error });
    }
  }
  return moved;
}

/**
 * Moves moved files back to their source name, side files first and the main file last. A failed side file is
 * swallowed so the other side files still go, but the main file then stays where it was moved to, so a main file at
 * the source name never lacks a side file of its own; nothing is deleted.
 *
 * @param sourcePath the main file of the names they came from
 * @param targetPath the main file of the names they were moved to
 * @param moved the suffixes that were moved
 * @param fileSystem the rename to use
 * @returns resolves once every move back was tried
 */
async function moveBack(
  sourcePath: string,
  targetPath: string,
  moved: string[],
  fileSystem: SwapFileSystem,
): Promise<void> {
  let complete = true;
  for (const suffix of MOVE_ORDER) {
    if (!moved.includes(suffix) || (suffix === '' && !complete)) continue;
    try {
      await fileSystem.rename(targetPath + suffix, sourcePath + suffix);
    } catch {
      complete = false;
    }
  }
}

/**
 * A replaced name not taken yet by any file of a replaced set: the stamp, then `-2`, `-3` and so on.
 *
 * @param databaseFilePath the live database file
 * @param now the time of the replacement
 * @returns the name of the main file of the new set
 */
async function freeReplacedName(databaseFilePath: string, now: Date): Promise<string> {
  const base = replacedName(now, basename(databaseFilePath));
  const names = await namesIn(dirname(databaseFilePath));
  const isTaken = (candidate: string): boolean =>
    names.some((name) => name === candidate || SIDE_FILE_SUFFIXES.some((suffix) => name === candidate + suffix));
  if (!isTaken(base)) return base;
  let counter = 2;
  while (isTaken(`${base}-${counter}`)) counter++;
  return `${base}-${counter}`;
}

/**
 * Deletes the replaced sets of a database beyond `REPLACED_KEEP_COUNT`, with their side files; best effort, never
 * rejects. The kept set (the one a replacement just made) always survives, whatever its stamp, so a clock that was
 * ahead cannot delete it; the remaining slots go to the newest others.
 *
 * @param databaseFilePath the live database file
 * @param keptName the name of the set that must survive; null keeps the newest only
 * @returns resolves once every old set was tried
 */
export async function pruneReplaced(databaseFilePath: string, keptName: string | null = null): Promise<void> {
  const directory = dirname(databaseFilePath);
  const names = await namesIn(directory);
  const others = replacedSets(basename(databaseFilePath), names).filter((set) => set.name !== keptName);
  const slots = keptName === null ? REPLACED_KEEP_COUNT : REPLACED_KEEP_COUNT - 1;
  for (const set of others.slice(slots)) {
    for (const name of names.filter((candidate) => belongsToSet(candidate, set.name))) {
      try {
        await rm(join(directory, name), { force: true });
      } catch {
        // Best effort: the next replacement tries again.
      }
    }
  }
}

/**
 * The replaced sets among the names, newest first (by stamp, then counter).
 *
 * @param databaseFileName the database file name
 * @param names the names in its directory
 * @returns the sets
 */
function replacedSets(databaseFileName: string, names: string[]): ReplacedSet[] {
  const pattern = replacedPattern(databaseFileName);
  const sets = new Map<string, ReplacedSet>();
  for (const name of names) {
    const match = pattern.exec(name);
    if (!match) continue;
    const counter = match[2] === undefined ? 1 : Number(match[2]);
    const setName = name.slice(0, name.length - (match[3]?.length ?? 0));
    sets.set(setName, { name: setName, stamp: match[1]!, counter });
  }
  return [...sets.values()].sort(
    (left, right) => right.stamp.localeCompare(left.stamp) || right.counter - left.counter,
  );
}

/**
 * Whether a name is the main file or a side file of a set.
 *
 * @param name the name
 * @param setName the name of the set's main file
 * @returns true when it belongs to the set
 */
function belongsToSet(name: string, setName: string): boolean {
  return name === setName || SIDE_FILE_SUFFIXES.some((suffix) => name === setName + suffix);
}

/**
 * The names in a directory; an unreadable one counts as empty.
 *
 * @param directory the directory
 * @returns the names
 */
async function namesIn(directory: string): Promise<string[]> {
  try {
    return await readdir(directory);
  } catch {
    return [];
  }
}
