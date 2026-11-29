import type { ImageFingerprint } from '@assetforge/contracts';
import type { DuplicateRepository } from './ports/duplicate-repository.js';
import type { Storage } from './ports/storage.js';
import type { JobHandler } from './job-types.js';

/** The CPU queue job that fills one bounded batch of the persistent image index. */
export const IMAGE_FINGERPRINT_JOB = 'image.fingerprint';
/** Host adapter backed by the bounded media worker pool. */
export interface ImageFingerprintSource {
  fingerprint(path: string, signal?: AbortSignal): Promise<ImageFingerprint | null>;
}

/** One batch releases the CPU lane before the next so gallery extractions can run between batches. */
export function createImageFingerprintHandler(
  repository: DuplicateRepository,
  storage: Pick<Storage, 'absolutePath'>,
  source: ImageFingerprintSource,
): JobHandler {
  return {
    resourceClass: 'cpu',
    onInterrupted: 'requeue',
    run: (_job, signal) => fingerprintBatch(repository, storage, source, signal),
  };
}

/** Processes one batch; an aborted result stays pending rather than becoming unavailable. */
async function fingerprintBatch(
  repository: DuplicateRepository,
  storage: Pick<Storage, 'absolutePath'>,
  source: ImageFingerprintSource,
  signal: AbortSignal,
): Promise<void> {
  if ((await repository.stats()).paused) return;
  for (const file of await repository.pending()) {
    signal.throwIfAborted();
    const path = await storage.absolutePath(file.relativePath);
    const fingerprint = await source.fingerprint(path, signal);
    signal.throwIfAborted();
    await repository.put(file.sha256, fingerprint);
  }
}
