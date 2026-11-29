import type { FileRecord } from '@assetforge/contracts';
import { ApiError, call, describeError } from './api';
import { chunksOf, inChunks } from './batch-chunks';
import { assignFailures, type ResultFailure } from './components/ResultStrip';

// The per-item batches of the trash (delete, restore, delete permanently) and their answers.

/** The per-item batch channels of the trash. */
export type FileBatchChannel = 'files:trashMany' | 'files:restoreMany' | 'files:purgeMany';

/** The answer of a per-item batch, split. */
export interface FileBatchOutcome {
  /** The ids that went through. */
  doneIds: string[];
  /** One failure per item with an error, in item order. */
  failures: ResultFailure[];
  /** The first item's error with its code; null when no item failed. */
  firstError: ApiError | null;
}

/**
 * Sends one per-item batch for all `files`, split into requests of at most `MAX_BATCH_IDS`, and splits the
 * answer: the ids that went through and one failure per item with an error, named by the file's original name.
 * A failure of a whole request (e.g. the workspace closed) rejects; the requests before it stay applied.
 *
 * @param channel the batch channel
 * @param files the files
 * @returns the ids that went through, the failures and the first error
 */
export async function runFileBatch(channel: FileBatchChannel, files: readonly FileRecord[]): Promise<FileBatchOutcome> {
  const names = new Map(files.map((file) => [file.id, file.originalName]));
  const items = await inChunks(
    files.map((file) => file.id),
    async (fileIds) => (await call(channel, { fileIds })).items,
  );
  const failed = items.find((item) => item.error !== null)?.error ?? null;
  return {
    doneIds: items.flatMap((item) => (item.error === null ? [item.fileId] : [])),
    failures: assignFailures(items, (fileId) => names.get(fileId) ?? fileId),
    firstError: failed === null ? null : new ApiError(failed.code, failed.message),
  };
}

/** Runs a selection in short, cancellable steps while keeping the results of completed requests. */
export async function runFileBatchInSteps(
  channel: FileBatchChannel,
  files: readonly FileRecord[],
  control: { onStep(done: number, total: number, ids: string[]): void; isCancelled(): boolean },
): Promise<FileBatchOutcome & { stopped: string | null; cancelled: boolean }> {
  const outcome: FileBatchOutcome & { stopped: string | null; cancelled: boolean } = {
    doneIds: [],
    failures: [],
    firstError: null,
    stopped: null,
    cancelled: false,
  };
  let handled = 0;
  for (const chunk of chunksOf(files, 50)) {
    if (control.isCancelled()) return { ...outcome, cancelled: true };
    try {
      const step = await runFileBatch(channel, chunk);
      outcome.doneIds.push(...step.doneIds);
      outcome.failures.push(...step.failures);
      outcome.firstError ??= step.firstError;
      handled += chunk.length;
      control.onStep(handled, files.length, step.doneIds);
    } catch (caught) {
      return { ...outcome, stopped: describeError(caught) };
    }
  }
  return outcome;
}

/**
 * For a single-file action: the failure of its one item as a thrown error with its code, so the caller shows it.
 *
 * @param firstError the batch's first error; null when no item failed
 */
export function throwFirst(firstError: ApiError | null): void {
  if (firstError !== null) throw firstError;
}
