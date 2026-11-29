import type { AssetOperationProgress } from '@assetforge/contracts';

// The progress and the cancel of the one asset merge or purge that runs at a time. Both hold the exclusive queue of
// the workspace, so one tracker per host is enough. The tracker lives in memory only.

/** What a merge or purge reports and asks while it runs; counted in files. */
export interface AssetOperationHooks {
  /** Adds the files found at the start of a pass to the total. */
  onTotal(count: number): void;
  /** Counts one file as handled, whether it moved or failed. */
  onFileDone(): void;
  /** Whether a cancel was asked; checked before every file. */
  isCancelled(): boolean;
}

/** The tracker of the running merge or purge. */
export interface AssetOperationTracker {
  /**
   * Starts tracking an operation; whatever ran before is forgotten, so a cancel never carries over.
   *
   * @param kind merge or purge
   * @param assetId the merge source or the purged asset
   * @returns the hooks the operation calls
   */
  begin(kind: AssetOperationProgress['kind'], assetId: string): AssetOperationHooks;
  /** @returns a copy of the progress, or null when nothing runs */
  current(): AssetOperationProgress | null;
  /** @returns true when a running operation was marked as cancelling; false when nothing runs */
  cancel(): boolean;
  /** Stops tracking; a later cancel answers false. */
  end(): void;
}

/**
 * Creates a tracker that follows at most one operation.
 *
 * @returns the tracker, with nothing running
 */
export function createAssetOperationTracker(): AssetOperationTracker {
  let state: AssetOperationProgress | null = null;
  return {
    begin(kind, assetId) {
      const mine: AssetOperationProgress = { kind, assetId, done: 0, total: 0, cancelling: false };
      state = mine;
      // A hook of an operation that was replaced or ended changes nothing.
      return {
        onTotal: (count) => {
          if (state === mine) mine.total += count;
        },
        onFileDone: () => {
          if (state === mine) mine.done++;
        },
        isCancelled: () => state === mine && mine.cancelling,
      };
    },
    current: () => (state === null ? null : { ...state }),
    cancel() {
      if (state === null) return false;
      state.cancelling = true;
      return true;
    },
    end() {
      state = null;
    },
  };
}
