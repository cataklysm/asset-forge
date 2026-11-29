import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { lstat, mkdir, open, readdir, rename, rm, statfs, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  AssetForgeError,
  ExportTargetError,
  type ExportFolders,
  type ExportFolderTarget,
  type ExportWriteOutcome,
} from '@assetforge/core';
import { validateDirectoryRule, type ForbiddenRoots } from './chosen-directory.js';

// Kept free of Electron imports. Every write goes through a `.tmp` file and a rename inside the `.partial`
// folder; nothing outside that folder is written and no existing final folder is ever replaced.

/** The suffix of the folder that is being written. */
const PARTIAL_SUFFIX = '.partial';

/** The suffix of a file that is being written. */
const TEMPORARY_SUFFIX = '.tmp';

/** The system codes of a rename onto a folder that exists. */
const TARGET_EXISTS_CODES = new Set(['EEXIST', 'ENOTEMPTY', 'EPERM']);

/** What the export folder adapter is built with. */
export interface ExportFolderOptions {
  /** The folders a chosen directory must stay out of, asked at every check so later workspaces count. */
  roots: () => ForbiddenRoots | Promise<ForbiddenRoots>;
}

/**
 * The file system side of a training-set export.
 *
 * @param options the forbidden roots
 * @returns the export folders
 */
export function createExportFolders(options: ExportFolderOptions): ExportFolders {
  return {
    checkDirectory: (directory) => checkDirectory(directory, options),
    exists: entryExists,
    freeBytes,
    createPartial,
    copyInto,
    writeTextInto,
    removeFromPartial,
    listPartial,
    finish,
    listFinal,
  };
}

/**
 * Checks the chosen directory against the directory rule, with the roots of the moment.
 *
 * @param directory the directory
 * @param options the forbidden roots
 * @returns resolves when the directory may be used
 */
async function checkDirectory(directory: string, options: ExportFolderOptions): Promise<void> {
  await validateDirectoryRule(directory, await options.roots());
}

/**
 * The `.partial` folder of an export.
 *
 * @param target the export folder
 * @returns its path
 */
function partialPath(target: ExportFolderTarget): string {
  return join(target.directory, `${requireEntryName(target.folderName)}${PARTIAL_SUFFIX}`);
}

/**
 * The entry name when it is one plain name: not empty, not `.` or `..`, no separator. A name that merely
 * contains two dots is fine.
 *
 * @param name the name
 * @returns the name
 * @throws AssetForgeError when it could lead outside the folder
 */
function requireEntryName(name: string): string {
  if (name === '' || name === '.' || name === '..' || name.includes('/') || name.includes('\\')) {
    throw new AssetForgeError('invalid_operation', 'The export entry name is not valid');
  }
  return name;
}

/**
 * Whether `<directory>/<name>` exists; an unusable name rejects instead of throwing.
 *
 * @param directory the directory
 * @param name the entry name
 * @returns true when something is there
 */
async function entryExists(directory: string, name: string): Promise<boolean> {
  return pathExists(join(directory, requireEntryName(name)));
}

/**
 * Wraps an error of the export target so the core can tell it from a failing source.
 *
 * @param error the error
 * @returns the target error without the cause's message or path
 */
function targetError(error: unknown): ExportTargetError {
  return new ExportTargetError({ noSpace: isCode(error, 'ENOSPC') || isCode(error, 'EDQUOT') });
}

/**
 * Whether a path exists, links not followed.
 *
 * @param path the path
 * @returns true when something is there
 */
async function pathExists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if (isCode(error, 'ENOENT')) return false;
    throw error;
  }
}

/**
 * Whether an error carries a system code.
 *
 * @param error the error
 * @param code the code
 * @returns true when it matches
 */
function isCode(error: unknown, code: string): boolean {
  return (error as { code?: unknown } | null)?.code === code;
}

/**
 * The free space of the volume holding a directory.
 *
 * @param directory the directory
 * @returns the free bytes; null when it cannot be measured
 */
async function freeBytes(directory: string): Promise<number | null> {
  try {
    const facts = await statfs(directory);
    return Number(facts.bavail) * Number(facts.bsize);
  } catch {
    return null;
  }
}

/**
 * Creates the `.partial` folder.
 *
 * @param directory the directory
 * @param folderName the export folder name
 * @returns false when the `.partial` folder exists already; its content stays
 */
async function createPartial(directory: string, folderName: string): Promise<boolean> {
  try {
    await mkdir(partialPath({ directory, folderName }));
    return true;
  } catch (error) {
    if (isCode(error, 'EEXIST')) return false;
    throw error;
  }
}

/**
 * Streams a source into `<partial>/<name>.tmp`, checks its checksum and renames it onto `<name>`.
 *
 * @param target the export folder and the entry name
 * @param source the absolute path and the checksum it must have; null for none
 * @param signal aborts the copy
 * @returns the outcome; nothing is left behind unless it is `written`
 */
async function copyInto(
  target: ExportFolderTarget & { name: string },
  source: { absolutePath: string; expectedSha256: string | null },
  signal: AbortSignal,
): Promise<ExportWriteOutcome> {
  const final = join(partialPath(target), requireEntryName(target.name));
  const temporary = `${final}${TEMPORARY_SUFFIX}`;
  const handle = await openSource(source.absolutePath);
  if (handle === null) return 'source_missing';
  const hash = createHash('sha256');
  await streamToTemporary(handle, hash, temporary, signal);
  if (source.expectedSha256 !== null && hash.digest('hex') !== source.expectedSha256.toLowerCase()) {
    await rm(temporary, { force: true });
    return 'mismatch';
  }
  try {
    await rename(temporary, final);
  } catch (error) {
    throw targetError(error);
  }
  return 'written';
}

/**
 * Streams the source into the temporary file; an error of the write side becomes a target error.
 *
 * @param handle the open source
 * @param hash the hash fed by the stream
 * @param temporary the temporary file
 * @param signal aborts the copy
 * @throws ExportTargetError when the target failed, the read error when the source failed, or the abort reason
 */
async function streamToTemporary(
  handle: Awaited<ReturnType<typeof open>>,
  hash: ReturnType<typeof createHash>,
  temporary: string,
  signal: AbortSignal,
): Promise<void> {
  const reading = handle.createReadStream();
  const writing = createWriteStream(temporary, { flags: 'w' });
  let failedSide: 'source' | 'target' | null = null;
  reading.on('error', () => (failedSide ??= 'source'));
  writing.on('error', () => (failedSide ??= 'target'));
  try {
    await pipeline(reading, hashing(hash), writing, { signal });
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined);
    if (signal.aborted || failedSide !== 'target') throw error;
    throw targetError(error);
  }
}

/**
 * Opens the source for reading.
 *
 * @param path the source
 * @returns the handle; null when the file is gone
 */
async function openSource(path: string): Promise<Awaited<ReturnType<typeof open>> | null> {
  try {
    return await open(path, 'r');
  } catch (error) {
    if (isCode(error, 'ENOENT') || isCode(error, 'ENOTDIR')) return null;
    throw error;
  }
}

/**
 * A pass-through stream that feeds every chunk to a hash.
 *
 * @param hash the hash
 * @returns the stream
 */
function hashing(hash: ReturnType<typeof createHash>): Transform {
  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      hash.update(chunk);
      callback(null, chunk);
    },
  });
}

/**
 * Writes a UTF-8 text without a byte order mark through a `.tmp` file and a rename.
 *
 * @param target the export folder and the entry name
 * @param text the text
 */
async function writeTextInto(target: ExportFolderTarget & { name: string }, text: string): Promise<void> {
  const final = join(partialPath(target), requireEntryName(target.name));
  const temporary = `${final}${TEMPORARY_SUFFIX}`;
  try {
    await writeFile(temporary, Buffer.from(text, 'utf8'));
    await rename(temporary, final);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined);
    throw targetError(error);
  }
}

/**
 * Removes names inside the `.partial` folder; a name with a separator is ignored.
 *
 * @param target the export folder
 * @param names the entry names
 */
async function removeFromPartial(target: ExportFolderTarget, names: readonly string[]): Promise<void> {
  const folder = partialPath(target);
  for (const name of names) {
    if (!isPlainName(name)) continue;
    await rm(join(folder, name), { force: true });
  }
}

/**
 * Whether a name is one plain entry name.
 *
 * @param name the name
 * @returns true when it is a usable plain name
 */
function isPlainName(name: string): boolean {
  try {
    requireEntryName(name);
    return true;
  } catch {
    return false;
  }
}

/**
 * The entry names of the `.partial` folder.
 *
 * @param target the export folder
 * @returns the names; empty when it does not exist
 */
async function listPartial(target: ExportFolderTarget): Promise<string[]> {
  return (await listFolder(partialPath(target))) ?? [];
}

/**
 * The entry names of the final folder.
 *
 * @param target the export folder
 * @returns the names; null when it does not exist
 */
async function listFinal(target: ExportFolderTarget): Promise<string[] | null> {
  return listFolder(join(target.directory, requireEntryName(target.folderName)));
}

/**
 * The entry names of a folder.
 *
 * @param folder the folder
 * @returns its names; null when it does not exist
 */
async function listFolder(folder: string): Promise<string[] | null> {
  try {
    return await readdir(folder);
  } catch (error) {
    if (isCode(error, 'ENOENT')) return null;
    throw error;
  }
}

/**
 * Renames `.partial` onto the final folder; never replaces one.
 *
 * @param target the export folder
 * @returns false when the final folder exists
 */
async function finish(target: ExportFolderTarget): Promise<boolean> {
  const final = join(target.directory, requireEntryName(target.folderName));
  if (await pathExists(final)) return false;
  try {
    await rename(partialPath(target), final);
    return true;
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    if (typeof code === 'string' && TARGET_EXISTS_CODES.has(code)) return false;
    throw targetError(error);
  }
}
