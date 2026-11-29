import { useEffect, useRef, useState } from 'react';
import type { AnalysisTarget, CaptionPreview } from '@assetforge/contracts';
import { call, describeError } from '../api';

/** The preview counts of the caption start dialog. */
export interface CaptionPreviewState {
  /** The counts; while new ones are read, the ones read before; null before the first answer or after a failure. */
  preview: CaptionPreview | null;
  /** True while the counts are read. */
  previewing: boolean;
  /** Why the counts could not be read; null when they could. */
  previewError: string | null;
  /** Reads the counts again after a failure. */
  retry(): void;
}

/**
 * The caption preview counts of `target` for one provider and the `force` flag, read again whenever one of them
 * changes or `retry` is called; an answer that was superseded is dropped. The model is not part of the counts.
 *
 * @param open whether the dialog is open; nothing is read while it is closed
 * @param target what to caption; null reads nothing
 * @param providerId the provider entry; null reads nothing
 * @param force whether existing captions are replaced (AI) or get a proposal (manual)
 * @returns the counts, their state and the retry
 */
export function useCaptionPreview(
  open: boolean,
  target: AnalysisTarget | null,
  providerId: string | null,
  force: boolean,
): CaptionPreviewState {
  const [preview, setPreview] = useState<CaptionPreview | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  // Rises with every retry of a failed preview, so the preview effect runs again.
  const [previewRun, setPreviewRun] = useState(0);
  // The target as a value: a caller may pass an equal target as a new object on every render.
  const targetKey = target === null ? null : JSON.stringify(target);
  const targetRef = useRef(target);
  targetRef.current = target;

  useEffect(() => {
    const current = targetRef.current;
    setPreviewError(null);
    if (!open || current === null || providerId === null) {
      setPreview(null);
      setPreviewing(false);
      return;
    }
    // The counts read before stay shown (dimmed, with a spinner) until the new ones come; the start waits for them.
    let superseded = false;
    setPreviewing(true);
    call('captions:preview', { target: current, providerId, force })
      .then(
        (next) => {
          if (!superseded) setPreview(next);
        },
        (error: unknown) => {
          if (superseded) return;
          setPreview(null);
          setPreviewError(describeError(error));
        },
      )
      .finally(() => {
        if (!superseded) setPreviewing(false);
      });
    return () => {
      superseded = true;
    };
  }, [open, targetKey, providerId, force, previewRun]);

  return { preview, previewing, previewError, retry: () => setPreviewRun((run) => run + 1) };
}
