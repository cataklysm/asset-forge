import { Sparkles } from 'lucide-react';
import { PROPOSALS_LABEL, PROPOSALS_TITLE } from '../labels';
import { BUTTON } from '../ui';

// The toggle of the file lists that shows only files with a tag proposal.

/** The props of the toggle. */
interface Props {
  /** Whether only files with a tag proposal are shown. */
  pressed: boolean;
  /** Turns the filter on or off. */
  onToggle(): void;
}

/**
 * The Proposals toggle.
 *
 * @param props whether it is on and the toggle
 * @returns the button
 */
export function ProposalsToggle({ pressed, onToggle }: Props) {
  return (
    <button type="button" className={BUTTON} aria-pressed={pressed} title={PROPOSALS_TITLE} onClick={onToggle}>
      <Sparkles size={16} aria-hidden className="text-ai" />
      {PROPOSALS_LABEL}
    </button>
  );
}
