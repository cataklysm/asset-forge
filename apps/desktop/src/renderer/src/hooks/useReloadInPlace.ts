import { useEffect, useRef } from 'react';

// A host's reload token turned into an in-place refresh of a mounted list.

/**
 * Calls `refresh` once after every change of `token`, never on mount: the list was just loaded then.
 *
 * @param token the host's reload token; any change asks for one refresh
 * @param refresh reads the shown pages again in place (see `PagedList.refresh`)
 */
export function useReloadInPlace(token: number | string, refresh: () => void): void {
  const last = useRef(token);
  useEffect(() => {
    if (last.current === token) return;
    last.current = token;
    refresh();
  }, [token, refresh]);
}
