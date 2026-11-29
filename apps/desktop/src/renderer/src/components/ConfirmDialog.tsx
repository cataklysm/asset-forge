import { useRef, type ReactNode } from 'react';
import { CANCEL_LABEL } from '../labels';
import { BUTTON, BUTTON_DANGER } from '../ui';
import { Trash2 } from 'lucide-react';
import { Dialog } from './Dialog';

/** The props of `ConfirmDialog`. */
interface Props {
  /** Whether the dialog is shown. */
  open: boolean;
  /** The question, and the only text of the dialog (e.g. "Delete 2 files permanently?"). */
  title: string;
  /** Optional explanation of exactly what confirmation changes. */
  description?: string;
  /** The label of the confirm button. */
  confirmLabel: string;
  /** Marks a destructive confirmation. */
  destructive?: boolean;
  /** Content between the question and the buttons, e.g. the progress of the confirmed action. */
  children?: ReactNode;
  /** While the confirmed action runs: both buttons are disabled. */
  busy: boolean;
  /** Called by the confirm button. */
  onConfirm(): void;
  /** Called by Cancel and Esc. */
  onCancel(): void;
}

/**
 * Asks before an irreversible action. Cancel has the initial focus; Esc cancels, except while busy.
 *
 * @param props the question, the content, the confirm label, the busy flag and the two callbacks
 * @returns the dialog
 */
export function ConfirmDialog({
  open,
  title,
  description,
  children,
  confirmLabel,
  destructive = /delete|empty trash/i.test(confirmLabel),
  busy,
  onConfirm,
  onCancel,
}: Props) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  return (
    <Dialog open={open} title={title} onClose={() => !busy && onCancel()} initialFocusRef={cancelRef}>
      {description !== undefined && <p className="mb-4 text-sm text-muted">{description}</p>}
      {children !== undefined && <div className="mb-4">{children}</div>}
      <div className="flex justify-end gap-2">
        <button ref={cancelRef} type="button" className={BUTTON} disabled={busy} onClick={onCancel}>
          {CANCEL_LABEL}
        </button>
        <button type="button" className={destructive ? BUTTON_DANGER : BUTTON} disabled={busy} onClick={onConfirm}>
          {destructive && <Trash2 size={15} aria-hidden />}
          {confirmLabel}
        </button>
      </div>
    </Dialog>
  );
}
