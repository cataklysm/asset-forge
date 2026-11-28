import type { FileRecord } from '@assetforge/contracts';
import { isAnalysable } from './analysis.js';
import { JobError } from './job-types.js';
import type { ModelImageSource } from './ports/vision-provider.js';
import type { WorkspaceSession } from './session.js';

// The 1024 px model JPEG of an analysable file, shared by the analysis, Image to prompt and the caption job.

/** The model JPEG of a file and the checksum of the content it was made from. */
export interface ModelImage {
  /** The JPEG. */
  image: Uint8Array;
  /** The checksum of the file it was made from. */
  sha256: string;
}

/**
 * An analysable file.
 *
 * @param session the open workspace
 * @param fileId the file
 * @returns its record
 * @throws `JobError('file_unavailable')` when it is unknown or not analysable
 */
export async function loadAnalysable(session: WorkspaceSession, fileId: string): Promise<FileRecord> {
  const file = await session.database.files.get(fileId);
  if (file === null || !isAnalysable(file)) throw new JobError('file_unavailable');
  return file;
}

/**
 * The model JPEG of a file at its current path.
 *
 * @param session the open workspace
 * @param images makes the JPEG
 * @param file the file
 * @param signal aborts the run; a render still waiting for a worker is then dropped
 * @returns the JPEG; null when none could be made from that path
 * @throws `JobError('file_unavailable')` when the path cannot be resolved or the read fails, or the signal's reason
 *   when it aborted meanwhile
 */
async function jpegOf(
  session: WorkspaceSession,
  images: ModelImageSource,
  file: FileRecord,
  signal: AbortSignal,
): Promise<Uint8Array | null> {
  let image: Uint8Array | null;
  try {
    image = await images.jpeg(await session.storage.absolutePath(file.relativePath), signal);
  } catch (cause) {
    signal.throwIfAborted();
    throw new JobError('file_unavailable', { cause });
  }
  // A dropped render answers null; that is the cancel, not a file that cannot be read.
  signal.throwIfAborted();
  return image;
}

/**
 * The model JPEG of an analysable file and the checksum of the content it was made from.
 *
 * @param session the open workspace
 * @param images makes the JPEG
 * @param fileId the file
 * @param signal aborts the run
 * @returns the JPEG and the checksum
 * @throws `JobError('file_unavailable')` when the file is unknown, not analysable or no image can be produced, or the
 *   signal's reason when it aborted meanwhile
 */
export async function readModelImage(
  session: WorkspaceSession,
  images: ModelImageSource,
  fileId: string,
  signal: AbortSignal,
): Promise<ModelImage> {
  let file = await loadAnalysable(session, fileId);
  let image = await jpegOf(session, images, file, signal);
  if (image === null) {
    // The file may have been assigned or moved while it was read: try once more at its new path.
    const again = await loadAnalysable(session, fileId);
    if (again.relativePath === file.relativePath) throw new JobError('file_unavailable');
    file = again;
    image = await jpegOf(session, images, file, signal);
    if (image === null) throw new JobError('file_unavailable');
  }
  return { image, sha256: file.sha256! };
}
