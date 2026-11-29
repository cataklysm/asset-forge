import { useCallback, useEffect, useRef, useState } from 'react';
import type { TrashedAsset } from '@assetforge/contracts';
import { findTrashedAsset } from '../trashed-asset-lookup';
import { useTrash } from '../trash-context';

// The asset of the trashed-asset view, kept in step with the trash.

/** What the view reads of its asset. */
export interface TrashedAssetState {
  /** The asset as it was read last. */
  asset: TrashedAsset;
  /** Changes with every read that found the asset, so the file list can be read again. */
  version: number;
  /** Reads the asset again; `onGone` runs when it no longer exists or is no longer in the trash. */
  refresh(): void;
}

/**
 * Keeps the shown trashed asset current: read again on demand and whenever the number of trashed assets changes
 * (Empty trash, a restore elsewhere).
 *
 * @param initial the asset the view was opened with
 * @param onGone called when the asset is gone or no longer in the trash
 * @returns the asset, a version counter and the refresh
 */
export function useTrashedAsset(initial: TrashedAsset, onGone: () => void): TrashedAssetState {
  const [asset, setAsset] = useState(initial);
  const [version, setVersion] = useState(0);
  const goneRef = useRef(onGone);
  const aliveRef = useRef(true);
  const { assetCount } = useTrash();
  const previousCount = useRef(assetCount);
  useEffect(() => {
    goneRef.current = onGone;
  });
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);
  const refresh = useCallback(() => {
    findTrashedAsset(initial.id).then(
      (found) => {
        if (!aliveRef.current) return;
        if (found === null) goneRef.current();
        else {
          setAsset(found);
          setVersion((count) => count + 1);
        }
      },
      () => {},
    );
  }, [initial.id]);
  useEffect(() => {
    const before = previousCount.current;
    previousCount.current = assetCount;
    if (before !== null && assetCount !== null && before !== assetCount) refresh();
  }, [assetCount, refresh]);
  return { asset, version, refresh };
}
