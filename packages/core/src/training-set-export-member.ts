import type { FileRecord } from '@assetforge/contracts';
import { isAnalysable } from './analysis.js';
import { JobError } from './job-types.js';
import type {
  ExportFolders,
  ExportFolderTarget,
  ExportWriteOutcome,
  TrainingImageSource,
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
  await writer.folders.writeTextInto({ ...writer.target, name: `${stem}.txt` }, caption?.text ?? '');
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
  try {
    return await writer.images.fullRendition({ sha256: file.sha256, absolutePath }, writer.signal);
  } catch (cause) {
    writer.signal.throwIfAborted();
    throw cause;
  }
}

/**
 * Copies a file into the export folder. A failing copy is a lost storage or a member that cannot be read.
 *
 * @param writer the workspace, the folders and the signal
 * @param name the entry name
 * @param source the absolute path and the checksum it must have
 * @returns what the copy did; a throw with reachable storage counts as a source that is gone
 * @throws `JobError('storage_unreachable')` when a failed copy finds the storage gone, or the signal's reason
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
    if (!(await writer.session.storage.isReachable())) throw new JobError('storage_unreachable', { cause });
    return 'source_missing';
  }
}
