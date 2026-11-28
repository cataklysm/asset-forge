import type { JobView } from '@assetforge/contracts';
import type { LiveFiles } from './hooks/useLiveFiles';
import { LINKED_FILE_FAILED } from './labels';
import type { PagedState } from './paged-list';

/**
 * The files the loaded jobs name: a job with a file id and a file name (a purged file has no name).
 *
 * @param state the jobs list
 * @returns the file ids, each once
 */
export function namedFileIds(state: PagedState<JobView>): string[] {
  const ids = new Set<string>();
  for (const entry of state.pages.values()) {
    if (entry.status !== 'loaded') continue;
    for (const job of entry.items) if (job.fileId !== null && job.fileName !== null) ids.add(job.fileId);
  }
  return [...ids];
}

/** What following a file link works with. */
export interface FollowDependencies {
  liveFiles: LiveFiles;
  /** Shows the file in the linked file dialog; rejects when it cannot be read. */
  openFile(fileId: string): Promise<void>;
  /** Shows (or with null clears) the alert of the screen. */
  setError(message: string | null): void;
}

/**
 * Follows the file link of a job: reads again whether the file is still live (it may have gone to the
 * trash since the list was read, which turns the link into plain text) and opens it when it is.
 *
 * @param fileId the file
 * @param dependencies the live files, the opener and the alert
 * @returns resolves once done; never rejects
 */
export async function followJobFile(fileId: string, dependencies: FollowDependencies): Promise<void> {
  dependencies.setError(null);
  if (!(await dependencies.liveFiles.check(fileId))) return;
  await dependencies.openFile(fileId).catch(() => dependencies.setError(LINKED_FILE_FAILED));
}
