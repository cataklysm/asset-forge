import type { IpcRequest, IpcResponse } from '@assetforge/contracts';
import { ApiError, call, describeError } from './api';
import { chunksOf } from './batch-chunks';

// Emptying the trash step by step, so that the lists shrink while it runs and a bar can show how far it got: first
// every item in the trash is read (a snapshot, so that nothing trashed later is deleted), then the files go in small
// batches, then every asset and every project on its own. Cancel is asked before every step.

/** How many trashed files one `files:purgeMany` request deletes. */
export const EMPTY_FILE_STEP = 50;
/** The page size of the snapshot reads. */
const SNAPSHOT_PAGE = 200;

/** How far an empty got. */
export interface EmptyProgress {
  /** The items handled so far. */
  done: number;
  /** The items in the snapshot; 0 while it is read. */
  total: number;
  /** Whether a cancel was asked for. */
  cancelling: boolean;
}

/** What an empty ended with. */
export interface EmptyOutcome {
  /** The items deleted permanently. */
  purged: number;
  /** The items that could not be deleted. */
  failed: number;
  /** The message of the first failure, if any. */
  firstFailure: string | null;
  /** Whether it stopped because of a cancel. */
  cancelled: boolean;
  /** The error that stopped it; null when it ran to the end or was cancelled. */
  stopped: string | null;
}

/** What a run reports to and asks. */
export interface EmptyStepDependencies {
  /** Called after every step with the counts so far. */
  onStep(done: number, total: number): void;
  /** Whether a cancel was asked for. */
  isCancelled(): boolean;
}

/** The items of the trash when the empty started. */
interface TrashSnapshot {
  fileIds: string[];
  assetIds: string[];
  projectIds: string[];
}

/** The running counts of one empty. */
interface Tally {
  done: number;
  total: number;
  purged: number;
  failed: number;
  firstFailure: string | null;
}

/** Channels that answer a page with `items` and `total`. */
type PagedChannel = 'files:list' | 'assets:listTrashed' | 'projects:listTrashed';

/**
 * Reads every id of a paged trash listing.
 *
 * @param channel the listing
 * @param extra request fields beside the page
 * @returns the ids in listing order
 */
async function allIds<C extends PagedChannel>(channel: C, extra: Omit<IpcRequest<C>, 'offset' | 'limit'>) {
  const ids: string[] = [];
  for (;;) {
    const request = { ...extra, offset: ids.length, limit: SNAPSHOT_PAGE } as IpcRequest<C>;
    const page = (await call(channel, request)) as IpcResponse<C> & { items: { id: string }[]; total: number };
    ids.push(...page.items.map((item) => item.id));
    if (page.items.length < SNAPSHOT_PAGE || ids.length >= page.total) return ids;
  }
}

/**
 * Reads the items in the trash.
 *
 * @returns the ids of the trashed files, assets and projects
 */
async function readSnapshot(): Promise<TrashSnapshot> {
  const fileIds = await allIds('files:list', { scope: { kind: 'trash' } } as Omit<
    IpcRequest<'files:list'>,
    'offset' | 'limit'
  >);
  const assetIds = await allIds('assets:listTrashed', {});
  const projectIds = await allIds('projects:listTrashed', {});
  return { fileIds, assetIds, projectIds };
}

/**
 * Whether a failure only says that the item left the trash meanwhile (deleted or restored); it then counts as done.
 *
 * @param error the failure
 * @returns whether the item is simply gone
 */
function leftTheTrash(error: { code: string; message: string }): boolean {
  return (
    error.code === 'not_found' || (error.code === 'invalid_operation' && error.message.endsWith('not in the trash'))
  );
}

/**
 * Counts one failure.
 *
 * @param tally the counts
 * @param message the failure's message
 */
function countFailure(tally: Tally, message: string): void {
  tally.failed += 1;
  tally.firstFailure ??= message;
}

/**
 * Deletes one batch of trashed files.
 *
 * @param tally the counts
 * @param fileIds the files
 */
async function purgeFiles(tally: Tally, fileIds: string[]): Promise<void> {
  const { items } = await call('files:purgeMany', { fileIds });
  for (const item of items) {
    if (item.error === null) tally.purged += 1;
    else if (!leftTheTrash(item.error)) countFailure(tally, item.error.message);
  }
}

/**
 * Deletes one trashed asset or project; a failure of that item is counted, not thrown.
 *
 * @param tally the counts
 * @param purge the request
 * @returns settles when the item was handled
 */
async function purgeOne(tally: Tally, purge: () => Promise<boolean>): Promise<void> {
  try {
    if (await purge()) tally.purged += 1;
    else countFailure(tally, 'Not finished. Run it again');
  } catch (caught) {
    if (caught instanceof ApiError && leftTheTrash(caught)) return;
    countFailure(tally, describeError(caught));
  }
}

/**
 * The steps of an empty: file batches, then one per asset, then one per project.
 *
 * @param snapshot the items in the trash
 * @param tally the counts the steps write
 * @returns the steps with the number of items each handles
 */
function stepsOf(snapshot: TrashSnapshot, tally: Tally): { size: number; run(): Promise<void> }[] {
  return [
    ...chunksOf(snapshot.fileIds, EMPTY_FILE_STEP).map((ids) => ({
      size: ids.length,
      run: () => purgeFiles(tally, ids),
    })),
    ...snapshot.assetIds.map((assetId) => ({
      size: 1,
      run: () => purgeOne(tally, async () => (await call('assets:purge', { assetId })).purged),
    })),
    ...snapshot.projectIds.map((projectId) => ({
      size: 1,
      run: () => purgeOne(tally, async () => (await call('projects:purge', { projectId }), true)),
    })),
  ];
}

/**
 * Empties the trash step by step. A request that fails as a whole stops the run.
 *
 * @param dependencies the step report and the cancel question
 * @returns the outcome; never rejects
 */
export async function emptyTrashInSteps(dependencies: EmptyStepDependencies): Promise<EmptyOutcome> {
  const tally: Tally = { done: 0, total: 0, purged: 0, failed: 0, firstFailure: null };
  const outcome = (cancelled: boolean, stopped: string | null): EmptyOutcome => ({
    purged: tally.purged,
    failed: tally.failed,
    firstFailure: tally.firstFailure,
    cancelled,
    stopped,
  });
  try {
    const snapshot = await readSnapshot();
    const steps = stepsOf(snapshot, tally);
    tally.total = steps.reduce((sum, step) => sum + step.size, 0);
    dependencies.onStep(0, tally.total);
    for (const step of steps) {
      if (dependencies.isCancelled()) return outcome(true, null);
      await step.run();
      tally.done += step.size;
      dependencies.onStep(tally.done, tally.total);
    }
    return outcome(false, null);
  } catch (caught) {
    return outcome(false, describeError(caught));
  }
}
