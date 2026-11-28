import type { ReactNode } from 'react';
import { FOCUS } from '../ui';

/** The props of `Link`. */
interface Props {
  /** Called when the link is followed. */
  onFollow(): void;
  /** The link text. */
  children: ReactNode;
  /** The tooltip. */
  title?: string;
  /** Extra classes. */
  className?: string;
  /** Shown dimmed and not followed (e.g. while an import runs); stays focusable for its tooltip. */
  disabled?: boolean;
  /** The tab index, for a link inside a grid row with one tabbable row; the default order otherwise. */
  tabIndex?: number;
}

/**
 * An in-app navigation target: a real link that never navigates the document.
 *
 * @param props the follow callback, the text, the tooltip, extra classes, the disabled flag and the tab index
 * @returns the link
 */
export function Link({ onFollow, children, title, className = '', disabled = false, tabIndex }: Props) {
  return (
    <a
      href="#"
      title={title}
      tabIndex={tabIndex}
      aria-disabled={disabled || undefined}
      onClick={(event) => {
        event.preventDefault();
        if (!disabled) onFollow();
      }}
      className={`rounded-sm text-accent aria-disabled:opacity-50 ${disabled ? '' : 'hover:underline'} ${FOCUS} ${className}`}
    >
      {children}
    </a>
  );
}
