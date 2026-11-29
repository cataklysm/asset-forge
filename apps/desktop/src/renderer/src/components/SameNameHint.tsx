import { call } from '../api';
import { SEARCH_DEBOUNCE_MS, useDebouncedValue } from '../hooks/useDebouncedValue';
import { useLoad } from '../hooks/useLoad';
import { SAME_NAME_HINT, SAME_NAME_OPEN_LABEL } from '../labels';
import { MUTED } from '../ui';
import { Link } from './Link';

// The hint under the name of a new asset when a live asset already has that name.

/** The props of `SameNameHint`. */
interface Props {
  /** The name as typed. */
  name: string;
  /** An asset that never counts as a match, such as the one being renamed. */
  excludeId?: string;
  /** Opens the first asset with the same name. */
  onOpen(id: string): void;
}

/** The matches found for one name. */
interface Found {
  /** The trimmed name that was asked. */
  name: string;
  /** The assets with the same name, at most five. */
  matches: { id: string; name: string }[];
}

/**
 * Asks for the assets of a name once typing has rested.
 *
 * @param name the trimmed name; an empty one asks nothing
 * @param excludeId an asset that never counts as a match
 * @returns the name with its matches, or null for an empty name
 */
async function findSameName(name: string, excludeId: string | undefined): Promise<Found | null> {
  if (name === '') return null;
  const answer = await call('assets:findByName', excludeId === undefined ? { name } : { name, excludeId });
  return { name, matches: answer.matches };
}

/**
 * The line `An asset with this name already exists` with an Open link; nothing for no match, an empty name, a name
 * that is still being asked or a failed lookup. It never blocks anything.
 *
 * @param props the typed name, the excluded asset and the open callback
 * @returns the hint, or nothing
 */
export function SameNameHint({ name, excludeId, onOpen }: Props) {
  const trimmed = name.trim();
  const rested = useDebouncedValue(trimmed, SEARCH_DEBOUNCE_MS);
  const lookup = useLoad(() => findSameName(rested, excludeId), [rested, excludeId]);
  const first = lookup.data?.matches[0];
  if (lookup.error !== null || lookup.data?.name !== trimmed || first === undefined) return null;
  return (
    <p className={`flex items-center gap-2 text-sm ${MUTED}`}>
      <span>{SAME_NAME_HINT}</span>
      <Link onFollow={() => onOpen(first.id)}>{SAME_NAME_OPEN_LABEL}</Link>
    </p>
  );
}
