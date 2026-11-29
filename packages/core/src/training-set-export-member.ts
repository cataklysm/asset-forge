import type { FileRecord } from '@assetforge/contracts';
import { isAnalysable } from './analysis.js';
import { JobError } from './job-types.js';
import {
  ExportTargetError,
  type ExportFolders,
  type ExportFolderTarget,
  type ExportWriteOutcome,
  type TrainingImageSource,
} from './ports/export-folders.js';
import type { WorkspaceSession } from './session.js';
import { exportExtensionOf, memberFileStem } from './training-set-export-names.js';

// One member of an export: its image and its caption text, or a skip that leaves no file of its own behind.

/** What happened to a member. */
export type MemberOutcome = 'written' | 'unavailable' | 'no_caption';

/** Everything writing one member needs. */
export interface MemberWriter {
  /** The open workspace. */
  session: WorkspaceSession;
  /** The file system side of the export. */
  folders: ExportFolders;
  /** The renditions of originals that are not streamed. */
  images: TrainingImageSource;
  /** The export folder. */
  target: ExportFolderTarget;
  /** What to do with a member without a caption. */
  missingCaption: 'skip' | 'empty';
  /** How many members the export has; sets the number width. */
  memberCount: number;
  /** Aborts the run. */
  signal: AbortSignal;
}

/** Every file name ending a member can own. */
const MEMBER_ENDINGS = ['.png', '.jpg', '.webp', '.txt'] as const;

/**
 * Writes one member into the `.partial` folder; a skipped one has every file of its own removed.
 *
 * @param writer the workspace, the folders and the export settings
 * @param member the file and its number
 * @returns written, or why the member was skipped
 * @throws `JobError('storage_unreachable')` when the storage cannot be reached, or the signal's reason
 */
export async function writeMember(
  writer: MemberWriter,
  member: { fileId: string; number: number },
): Promise<MemberOutcome> {
  const stem = memberFileStem(member.number, writer.memberCount);
  const outcome = await tryWriteMember(writer, member.fileId, stem);
  if (outcome !== 'written') {
    await writer.folders.removeFromPartial(
      writer.target,
      MEMBER_ENDINGS.map((ending) => `${stem}${ending}`),
    );
  }
  return outcome;
}

/**
 * The write itself, without the clean-up of a skip.
 *
 * @param writer the workspace, the folders and the export settings
 * @param fileId the file
 * @param stem the file name stem
 * @returns the outcome
 */
async function tryWriteMember(writer: MemberWriter, fileId: string, stem: string): Promise<MemberOutcome> {
  const file = await writer.session.database.files.get(fileId);
  if (file === null || !isAnalysable(file)) return 'unavailable';
  const caption = (await writer.session.database.captions.get(fileId)).caption;
  if (caption === null && writer.missingCaption === 'skip') return 'no_caption';
  if (!(await writer.session.storage.isReachable())) throw new JobError('storage_unreachable');
  if (!(await writeImage(writer, file, stem))) return 'unavailable';
  await writeText(writer, `${stem}.txt`, caption?.text ?? '');
  return 'written';
}

/**
 * Writes the image of a member: the original as it is, or the lossless rendition as PNG.
 *
 * @param writer the workspace, the folders and the export settings
 * @param file the file record
 * @param stem the file name stem
 * @returns whether an image was written
 * @throws `JobError('storage_unreachable')` when a failed copy finds the storage gone, or the signal's reason
 */
async function writeImage(writer: MemberWriter, file: FileRecord, stem: string): Promise<boolean> {
  const absolutePath = await writer.session.storage.absolutePath(file.relativePath);
  const extension = exportExtensionOf(file.mimeType);
  if (extension !== null) {
    const outcome = await copyOriginal(writer, `${stem}${extension}`, { absolutePath, expectedSha256: file.sha256 });
    return outcome === 'written';
  }
  const rendition = await renditionOf(writer, file, absolutePath);
  if (rendition === null) return false;
  return (await copyOriginal(writer, `${stem}.png`, { absolutePath: rendition, expectedSha256: null })) === 'written';
}

/**
 * Asks for the lossless rendition of an original.
 *
 * @param writer the image source and the signal
 * @param file the file record
 * @param absolutePath the absolute path of the original
 * @returns the path of the PNG; null when none can be made
 */
async function renditionOf(writer: MemberWriter, file: FileRecord, absolutePath: string): Promise<string | null> {
  if (file.sha256 === null) return null;
  let path: string | null;
  try {
    path = await writer.images.fullRendition({ sha256: file.sha256, absolutePath }, writer.signal);
  } catch (cause) {
    writer.signal.throwIfAborted();
    await requireReachableStorage(writer, cause);
    throw cause;
  }
  if (path === null) await requireReachableStorage(writer, undefined);
  return path;
}

/**
 * Fails the run when the storage cannot be reached, so a dropped storage is never counted as a missing member.
 *
 * @param writer the workspace
 * @param cause the failure that made the storage worth checking
 * @throws `JobError('storage_unreachable')` when the storage cannot be reached
 */
async function requireReachableStorage(writer: MemberWriter, cause: unknown): Promise<void> {
  if (!(await writer.session.storage.isReachable())) throw new JobError('storage_unreachable', { cause });
}

/**
 * Writes the caption text; a failing target fails the run.
 *
 * @param writer the folders and the target
 * @param name the entry name
 * @param text the text
 * @throws `JobError('export_no_space')` or `JobError('export_location_unreachable')` when the target fails
 */
async function writeText(writer: MemberWriter, name: string, text: string): Promise<void> {
  try {
    await writer.folders.writeTextInto({ ...writer.target, name }, text);
  } catch (cause) {
    throw targetJobError(cause);
  }
}

/**
 * The job error of a target failure; any other error is handed back unchanged.
 *
 * @param cause the error
 * @returns the job error, or the cause itself
 */
export function targetJobError(cause: unknown): unknown {
  if (!(cause instanceof ExportTargetError)) return cause;
  return new JobError(cause.noSpace ? 'export_no_space' : 'export_location_unreachable', { cause });
}

/**
 * Copies a file into the export folder. A failing copy is a lost storage or a member that cannot be read.
 *
 * @param writer the workspace, the folders and the signal
 * @param name the entry name
 * @param source the absolute path and the checksum it must have
 * @returns what the copy did; a throw with reachable storage counts as a source that is gone
 * @throws `JobError('storage_unreachable')` when a failed copy finds the storage gone, a target job error when the
 *   export folder cannot be written, or the signal's reason
 */
async function copyOriginal(
  writer: MemberWriter,
  name: string,
  source: { absolutePath: string; expectedSha256: string | null },
): Promise<ExportWriteOutcome> {
  try {
    return await writer.folders.copyInto({ ...writer.target, name }, source, writer.signal);
  } catch (cause) {
    writer.signal.throwIfAborted();
    if (cause instanceof ExportTargetError) throw targetJobError(cause);
    await requireReachableStorage(writer, cause);
    return 'source_missing';
  }
}
