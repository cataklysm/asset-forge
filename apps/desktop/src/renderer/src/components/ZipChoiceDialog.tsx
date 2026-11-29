import { useEffect, useRef, useState, type ReactNode } from 'react';
import { baseName, isZipPath } from '../import-result';
import {
  archiveCountLabel,
  CANCEL_LABEL,
  IMPORT_AS_FILE_LABEL,
  IMPORT_AS_FILE_TITLE,
  UNPACK_LABEL,
  UNPACK_TITLE,
  ZIP_ARCHIVE_TITLE,
  ZIP_CANCEL_TITLE,
} from '../labels';
import { BUTTON } from '../ui';
import { Dialog } from './Dialog';
import { ImportDestination, type ImportDestinationValue } from './ImportDestination';

// The question whether picked ZIP archives are unpacked, asked before an import starts.

/** true = unpack, false = import as file, null = cancelled. */
type Answer = boolean | null;

/** The open question. */
interface Pending {
  /** The picked ZIP archives. */
  zipPaths: readonly string[];
  ordinaryCount: number;
  destination?: ImportDestinationValue;
  /** Ends the wait of `choose`. */
  resolve(answer: Answer): void;
}

/**
 * Ends the open question, if any, with `answer`.
 *
 * @param pendingRef the open question; cleared
 * @param answer the answer its caller receives
 */
function settle(pendingRef: { current: Pending | null }, answer: Answer): void {
  const open = pendingRef.current;
  pendingRef.current = null;
  open?.resolve(answer);
}

/**
 * Asks whether picked ZIP archives are unpacked or imported as files, before an import starts.
 * The screen renders `dialog` and awaits `choose`; Unpack has the initial focus, Esc cancels.
 *
 * @returns the question and the dialog to render
 */
export function useZipChoice(): {
  /** true = unpack, false = import as file, null = cancelled. Resolves false at once, without a dialog, when no path is a ZIP. */
  choose(sourcePaths: readonly string[], destination?: ImportDestinationValue): Promise<Answer>;
  /** The dialog; open while a question waits. */
  dialog: ReactNode;
} {
  const [pending, setPending] = useState<Pending | null>(null);
  // The open question outside the render, so that a second `choose` and the unmount can end it.
  const pendingRef = useRef<Pending | null>(null);
  useEffect(() => () => settle(pendingRef, null), []);

  function choose(sourcePaths: readonly string[], destination?: ImportDestinationValue): Promise<Answer> {
    const zipPaths = sourcePaths.filter(isZipPath);
    if (zipPaths.length === 0) return Promise.resolve(false);
    // A question still open is cancelled; its caller must not wait forever.
    settle(pendingRef, null);
    return new Promise<Answer>((resolve) => {
      const next = { zipPaths, ordinaryCount: sourcePaths.length - zipPaths.length, destination, resolve };
      pendingRef.current = next;
      setPending(next);
    });
  }

  function answer(value: Answer) {
    settle(pendingRef, value);
    setPending(null);
  }

  return { choose, dialog: <ZipChoiceDialog pending={pending} onAnswer={answer} /> };
}

/**
 * The question's dialog: Cancel, Import as file and Unpack, which has the initial focus.
 *
 * @param props the open question (null: closed) and the answer's receiver
 * @returns the dialog
 */
function ZipChoiceDialog({ pending, onAnswer }: { pending: Pending | null; onAnswer(value: Answer): void }) {
  const unpackRef = useRef<HTMLButtonElement>(null);
  const zipPaths = pending?.zipPaths ?? [];
  return (
    <Dialog
      open={pending !== null}
      title={ZIP_ARCHIVE_TITLE}
      onClose={() => onAnswer(null)}
      initialFocusRef={unpackRef}
    >
      <div className="space-y-4">
        <p className="break-words">
          {zipPaths.length === 1 ? baseName(zipPaths[0]!) : archiveCountLabel(zipPaths.length)}
          {(pending?.ordinaryCount ?? 0) > 0 && (
            <span className="ml-2 text-muted">
              + {pending!.ordinaryCount} {pending!.ordinaryCount === 1 ? 'file' : 'files'}
            </span>
          )}
        </p>
        {pending?.destination !== undefined && <ImportDestination {...pending.destination} />}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className={BUTTON} title={ZIP_CANCEL_TITLE} onClick={() => onAnswer(null)}>
            {CANCEL_LABEL}
          </button>
          <button type="button" className={BUTTON} title={IMPORT_AS_FILE_TITLE} onClick={() => onAnswer(false)}>
            {IMPORT_AS_FILE_LABEL}
          </button>
          <button
            ref={unpackRef}
            type="button"
            className={`${BUTTON} border-accent bg-nav-active`}
            title={UNPACK_TITLE}
            onClick={() => onAnswer(true)}
          >
            {UNPACK_LABEL}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
