import { BREADCRUMB_LABEL } from '../labels';
import { MUTED } from '../ui';
import { Link } from './Link';
import { Spinner } from './Spinner';

// The breadcrumb of a detail screen: the link back to its list, then the name of the open item.

/** The props of `Breadcrumb`. */
interface Props {
  /** The text of the link back to the list. */
  listLabel: string;
  /** The name of the open item once loaded; null before. */
  current: string | null;
  /** Goes back to the list. */
  onList(): void;
  /** The link waits, for example while an import runs. */
  disabled?: boolean;
  /** The tooltip of the link. */
  title?: string;
  /** The open item is read again in the background; a spinner shows it. */
  busy?: boolean;
}

/**
 * The breadcrumb back to a list, with the name of the open item and a spinner while it is read again.
 *
 * @param props the list link, the current name, the navigation back and the busy flag
 * @returns the breadcrumb navigation
 */
export function Breadcrumb({ listLabel, current, onList, disabled, title, busy = false }: Props) {
  return (
    <nav aria-label={BREADCRUMB_LABEL} className={`flex items-center gap-1 text-sm ${MUTED}`}>
      <Link onFollow={onList} disabled={disabled} title={title}>
        {listLabel}
      </Link>
      {current !== null && (
        <>
          <span> / </span>
          <span className="text-text">{current}</span>
        </>
      )}
      <Spinner busy={busy && current !== null} />
    </nav>
  );
}
