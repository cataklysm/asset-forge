import { MessageSquareText } from 'lucide-react';
import { CAPTION_MARKER_LABEL, CAPTION_MARKER_TITLE } from '../labels';

// The marker of a file that has a caption proposal waiting.

/**
 * Marks a file with a stored caption proposal: a speech bubble with text in the AI colour, unlike the sparkles of the
 * tag proposal marker.
 *
 * @param props extra classes
 * @returns the marker
 */
export function CaptionMarker({ className = '' }: { className?: string }) {
  return (
    <span
      role="img"
      aria-label={CAPTION_MARKER_LABEL}
      title={CAPTION_MARKER_TITLE}
      data-caption-marker=""
      className={`inline-flex shrink-0 text-ai ${className}`}
    >
      <MessageSquareText size={16} aria-hidden />
    </span>
  );
}
