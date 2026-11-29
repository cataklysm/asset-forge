import type { TrainingSetExportPayload, TrainingSetExportResult } from '@assetforge/contracts';
import { JobError } from './job-types.js';
import type { ExportFolders, ExportFolderTarget } from './ports/export-folders.js';
import { PARTIAL_SUFFIX } from './training-set-export-names.js';

// How an export run starts: into a fresh folder, into the folder of an earlier attempt, or not at all because an
// earlier attempt finished its final rename before the app stopped.

/** The image files an export writes. */
const IMAGE_NAME = /^\d{4,}\.(png|jpg|webp)$/;

/** What the start of a run found. */
export type ExportStart =
  { kind: 'continue' } | { kind: 'fresh' } | { kind: 'recovered'; result: TrainingSetExportResult };

/**
 * The folder an export writes.
 *
 * @param payload the export payload
 * @returns the directory and the final folder name
 */
export function exportTargetOf(payload: TrainingSetExportPayload): ExportFolderTarget {
  return { directory: payload.directory, folderName: payload.folderName };
}

/**
 * The result of a run that found its final folder: counted from the snapshot and the files present.
 *
 * @param payload the export payload
 * @param finalNames the entry names of the final folder
 * @returns the counts; what is neither exported nor without a caption counts as unavailable
 */
export function recoveredResult(
  payload: TrainingSetExportPayload,
  finalNames: readonly string[],
): TrainingSetExportResult {
  const exported = finalNames.filter((name) => IMAGE_NAME.test(name)).length;
  return {
    exported,
    skippedNoCaption: payload.withoutCaption,
    skippedUnavailable: Math.max(0, payload.members.length - exported),
    folderName: payload.folderName,
  };
}

/**
 * Decides how the run starts. Creates nothing for a continued or recovered run; for a fresh one it checks the free
 * space and creates the `.partial` folder.
 *
 * @param folders the file system side of the export
 * @param payload the export payload
 * @param snapshotBytes the stored size of every member in the snapshot, asked only for a fresh run
 * @returns continue, fresh (the folder was created) or recovered with the result to store
 * @throws `JobError('export_no_space')` when the free space is below the snapshot size,
 *   `JobError('export_location_unreachable')` when the folder cannot be created
 */
export async function startExport(
  folders: ExportFolders,
  payload: TrainingSetExportPayload,
  snapshotBytes: () => Promise<number>,
): Promise<ExportStart> {
  const { directory, folderName } = payload;
  if (await folders.exists(directory, `${folderName}${PARTIAL_SUFFIX}`)) return { kind: 'continue' };
  const finalNames = await folders.listFinal(exportTargetOf(payload));
  if (finalNames !== null) return { kind: 'recovered', result: recoveredResult(payload, finalNames) };
  const free = await folders.freeBytes(directory);
  if (free !== null && free < (await snapshotBytes())) throw new JobError('export_no_space');
  if (!(await folders.createPartial(directory, folderName))) throw new JobError('export_location_unreachable');
  return { kind: 'fresh' };
}
