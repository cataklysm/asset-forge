import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLeaveGuard } from '../leave-guard';
import type { CaptionEditor } from './useCaptionEditor';

// The question the file detail dialog asks before unsaved caption text is dropped: by its own steps (another file,
// closing, the review), by the main navigation through the leave guard (Settings, a library prompt), and by a host
// that replaces the shown file (the studio's linked dialog).

/** Asks before unsaved caption text is dropped; resolves to true when the text may go. */
export type CaptionLeaveQuestion = () => Promise<boolean>;

/** The open question: what runs on Discard and what runs on Cancel. */
interface OpenQuestion {
  proceed(): void;
  cancel(): void;
}

/** What the dialog uses. */
export interface CaptionLeave {
  /** Runs `action` at once while the text is saved, else after Discard. */
  leave(action: () => void): void;
  /** True while the question shows. */
  asking: boolean;
  /** Discard: drops the text and goes on. */
  confirm(): void;
  /** Cancel: stays. */
  cancel(): void;
}

/**
 * The release after Discard: set until the dropped text is committed, so a second question asked in the same step
 * (the navigation after the host's own one) lets it go.
 *
 * @param dirty whether the field holds unsaved text
 * @returns the flag; reset once the text is clean
 */
function useRelease(dirty: boolean): { current: boolean } {
  const released = useRef(false);
  useEffect(() => {
    if (!dirty) released.current = false;
  }, [dirty]);
  return released;
}

/**
 * Holds the question in `questionRef` while mounted; written after the commit, never during a render.
 *
 * @param questionRef the host's ref; undefined without one
 * @param ask the question of the latest render
 */
function useExposed(questionRef: { current: CaptionLeaveQuestion | null } | undefined, ask: CaptionLeaveQuestion) {
  useLayoutEffect(() => {
    if (questionRef === undefined) return undefined;
    questionRef.current = ask;
    return () => {
      questionRef.current = null;
    };
  });
}

/**
 * The leave question of the caption editor. While the field holds unsaved text the main navigation waits for it, and
 * `questionRef` (when given) holds it for a host that replaces the shown file.
 *
 * @param caption the caption editor of the shown file
 * @param questionRef filled with the question while mounted; optional
 * @returns the question's state and steps
 */
export function useCaptionLeave(
  caption: CaptionEditor,
  questionRef?: { current: CaptionLeaveQuestion | null },
): CaptionLeave {
  const [open, setOpen] = useState<OpenQuestion | null>(null);
  const released = useRelease(caption.dirty);
  useExposed(questionRef, () => ask());

  // Read when asked, not when rendered: the release is set between two questions of one step.
  const mustAsk = () => caption.dirty && !released.current;
  const leave = (action: () => void) => {
    if (mustAsk()) setOpen({ proceed: action, cancel: () => {} });
    else action();
  };
  const ask: CaptionLeaveQuestion = () =>
    new Promise<boolean>((resolve) => {
      if (!mustAsk()) resolve(true);
      else setOpen({ proceed: () => resolve(true), cancel: () => resolve(false) });
    });
  useLeaveGuard(caption.dirty ? ask : null);

  return {
    leave,
    asking: open !== null,
    confirm: () => {
      setOpen(null);
      released.current = true;
      caption.discard();
      open?.proceed();
    },
    cancel: () => {
      setOpen(null);
      open?.cancel();
    },
  };
}
