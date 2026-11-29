import { SPINNER_LABEL } from '../labels';

// The loading spinner: an indeterminate native <progress> drawn as a ring by `.loading-spinner` in index.css.

/** The props of the spinner. */
interface Props {
  /** Whether something is loading; without it only the reserved space is drawn. True by default. */
  busy?: boolean;
  /** The accessible name; 'Loading' by default. */
  label?: string;
  /** The edge length; 16 px by default, 32 px for a placeholder that stands for a whole section. */
  size?: 'small' | 'large';
}

const SIZE_CLASS = { small: 'size-4', large: 'size-8' } as const;
const SIZE_VARIABLE = { small: '', large: '[--spinner-size:32px] [--spinner-thickness:3px]' } as const;

/**
 * A spinner whose space is always kept, so showing and hiding it never moves the layout. It fades in after
 * a short delay, so a quick answer never flashes it.
 *
 * @param props whether something loads, the name and the size
 * @returns the spinner, or the empty space it takes while nothing loads
 */
export function Spinner({ busy = true, label = SPINNER_LABEL, size = 'small' }: Props) {
  return (
    <span className={`inline-flex shrink-0 items-center justify-center ${SIZE_CLASS[size]}`}>
      {busy && <progress aria-label={label} className={`loading-spinner ${SIZE_VARIABLE[size]}`} />}
    </span>
  );
}
