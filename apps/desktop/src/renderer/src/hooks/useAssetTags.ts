import { useEffect, useRef, useState } from 'react';
import type { TagAssignment } from '@assetforge/contracts';
import { call } from '../api';
import { useTags } from '../tags-context';

// The own tags of the asset a shown file belongs to, read through `assets:get` once per asset while the host is
// mounted. A tag rename drops what was read; a failed read shows no tags and is tried again when the asset is shown
// again.

/** The tags read so far, valid for one rename token. */
interface KnownTags {
  /** The rename token the tags were read under. */
  token: number;
  /** The tags per asset id. */
  byAsset: ReadonlyMap<string, readonly TagAssignment[]>;
}

/** No tags. */
const NONE: readonly TagAssignment[] = [];

/**
 * The own tags of an asset, for the file detail dialog.
 *
 * @param assetId the asset of the shown file; null for none
 * @returns the asset's tags; none while unknown, after a failed read or without an asset
 */
export function useAssetTags(assetId: string | null): readonly TagAssignment[] {
  const { renameToken } = useTags();
  const [known, setKnown] = useState<KnownTags>({ token: renameToken, byAsset: new Map() });
  // The reads under way, by rename token and asset id: an asset is asked once at a time.
  const asking = useRef(new Set<string>());
  const current = known.token === renameToken ? known.byAsset : null;
  const missing = assetId !== null && current?.has(assetId) !== true;

  useEffect(() => {
    if (assetId === null || !missing) return;
    const asked = `${renameToken}:${assetId}`;
    if (asking.current.has(asked)) return;
    asking.current.add(asked);
    call('assets:get', { id: assetId })
      .then(
        (asset) => setKnown((before) => withTags(before, renameToken, assetId, asset.tags)),
        () => {},
      )
      .finally(() => asking.current.delete(asked));
  }, [assetId, missing, renameToken]);

  return assetId === null ? NONE : (current?.get(assetId) ?? NONE);
}

/**
 * The known tags with the answer of one read; an answer read under an older rename token is dropped.
 *
 * @param before the known tags
 * @param token the rename token the read was started under
 * @param assetId the asset that was read
 * @param tags its tags
 * @returns the new known tags
 */
function withTags(before: KnownTags, token: number, assetId: string, tags: readonly TagAssignment[]): KnownTags {
  if (before.token > token) return before;
  const byAsset = before.token === token ? new Map(before.byAsset) : new Map<string, readonly TagAssignment[]>();
  return { token, byAsset: byAsset.set(assetId, tags) };
}
