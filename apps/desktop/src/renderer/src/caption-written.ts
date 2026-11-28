import { useEffect, useRef } from 'react';

// A caption written outside the caption section (Save as caption in Image to prompt): an open detail dialog of the
// same file reads its caption again. Nothing crosses IPC; the signal lives in this renderer only.

/** Hears the id of a file whose caption was written. */
type Listener = (fileId: string) => void;

const listeners = new Set<Listener>();

/**
 * Tells every listener that the caption of a file was written.
 *
 * @param fileId the file
 */
export function noteCaptionWritten(fileId: string): void {
  for (const listener of [...listeners]) listener(fileId);
}

/**
 * Calls `listener` whenever a caption is written elsewhere; the newest listener is always used.
 *
 * @param listener receives the file id
 */
export function useCaptionWritten(listener: Listener): void {
  const latest = useRef(listener);
  latest.current = listener;
  useEffect(() => {
    const forward: Listener = (fileId) => latest.current(fileId);
    listeners.add(forward);
    return () => {
      listeners.delete(forward);
    };
  }, []);
}
