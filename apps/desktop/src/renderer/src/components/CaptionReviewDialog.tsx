import { useRef, useState } from 'react';
import type { CaptionProposalView, CaptionView, FileCaption } from '@assetforge/contracts';
import { call, describeError } from '../api';
import {
  ACCEPT_LABEL,
  CANCEL_LABEL,
  DISCARD_LABEL,
  REVIEW_ACCEPT_TITLE,
  REVIEW_CAPTION_LABEL,
  REVIEW_CURRENT_HEADING,
  REVIEW_DISCARD_TITLE,
  REVIEW_NO_CAPTION,
  REVIEW_PROPOSAL_HEADING,
  proposalRecord,
} from '../labels';
import { ALERT, BUTTON, LABEL, MUTED } from '../ui';
import { Dialog } from './Dialog';

/** The props of `CaptionReviewDialog`. */
interface Props {
  open: boolean;
  /** The file whose proposal is reviewed. */
  fileId: string;
  /** The stored caption; null for none. */
  caption: CaptionView | null;
  /** The waiting proposal; nothing is shown without one. */
  proposal: CaptionProposalView | null;
  onClose(): void;
  /** The caption and proposal after Accept or Discard; the dialog closes right after. */
  onDone(result: FileCaption): void;
}

/** What a decision sets and tells. */
interface DecisionEffects {
  busyRef: { current: boolean };
  setBusy(busy: boolean): void;
  setError(message: string | null): void;
  onDone(result: FileCaption): void;
  onClose(): void;
}

/**
 * Sends Accept or Discard; on success hands the answer on and closes, otherwise shows the message.
 *
 * @param effects the setters and handlers
 * @param request the channel call that decides
 * @returns resolves once done; never rejects
 */
async function runDecision(effects: DecisionEffects, request: () => Promise<FileCaption>): Promise<void> {
  effects.busyRef.current = true;
  effects.setBusy(true);
  effects.setError(null);
  try {
    const result = await request();
    effects.onDone(result);
    effects.onClose();
  } catch (error) {
    effects.setError(describeError(error));
  } finally {
    effects.busyRef.current = false;
    effects.setBusy(false);
  }
}

/**
 * Starts a decision unless one is in flight.
 *
 * @param effects the setters and handlers
 * @param request the channel call that decides
 */
function decide(effects: DecisionEffects, request: () => Promise<FileCaption>): void {
  if (!effects.busyRef.current) void runDecision(effects, request);
}

/** The props of `CaptionColumn`. */
interface CaptionColumnProps {
  heading: string;
  /** The text; null shows the placeholder. */
  text: string | null;
  /** The record line under the heading; null for none. */
  record: string | null;
}

/**
 * One read-only column of the review: a heading, an optional record line and the text.
 *
 * @param props the heading, the text and the record line
 * @returns the column
 */
function CaptionColumn({ heading, text, record }: CaptionColumnProps) {
  return (
    <section aria-label={heading} className="flex min-w-0 flex-1 flex-col gap-1">
      <h3 className={LABEL}>{heading}</h3>
      {record !== null && <p className={`text-xs ${MUTED}`}>{record}</p>}
      <p className={`whitespace-pre-wrap break-words text-sm ${text === null ? MUTED : 'text-text'}`}>
        {text ?? REVIEW_NO_CAPTION}
      </p>
    </section>
  );
}

/**
 * Compares the waiting caption proposal of a file with its caption, read-only, and accepts or discards it.
 *
 * @param props the file, its caption and proposal, whether it is open and the handlers
 * @returns the dialog
 */
export function CaptionReviewDialog({ open, fileId, caption, proposal, onClose, onDone }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busyRef = useRef(false);

  // Every opening starts without the message of the last one.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setError(null);
  }

  const effects: DecisionEffects = { busyRef, setBusy, setError, onDone, onClose };
  // Replaces the caption with the proposal named by its creation time.
  const accept = () => {
    if (proposal !== null)
      decide(effects, () => call('captions:acceptProposal', { fileId, createdAt: proposal.createdAt }));
  };
  // Cancel, Esc and the backdrop; ignored while a decision is in flight.
  const close = () => {
    if (!busyRef.current) onClose();
  };

  return (
    <Dialog open={open} title={REVIEW_CAPTION_LABEL} onClose={close} size="wide">
      <div className="flex flex-col gap-4">
        {error !== null && (
          <p role="alert" className={ALERT}>
            {error}
          </p>
        )}
        <div className="flex gap-4">
          <CaptionColumn heading={REVIEW_CURRENT_HEADING} text={caption?.text ?? null} record={null} />
          <CaptionColumn
            heading={REVIEW_PROPOSAL_HEADING}
            text={proposal?.text ?? null}
            record={proposal === null ? null : proposalRecord(proposal)}
          />
        </div>
        <ReviewButtons
          busy={busy}
          decidable={proposal !== null}
          onCancel={close}
          onDiscard={() => decide(effects, () => call('captions:discardProposal', { fileId }))}
          onAccept={accept}
        />
      </div>
    </Dialog>
  );
}

/** The props of `ReviewButtons`. */
interface ReviewButtonsProps {
  busy: boolean;
  /** Whether a proposal is there to accept or discard. */
  decidable: boolean;
  onCancel(): void;
  onDiscard(): void;
  onAccept(): void;
}

/**
 * Cancel, Discard and Accept of the review.
 *
 * @param props whether a decision runs, whether one can be made and the handlers
 * @returns the button row
 */
function ReviewButtons({ busy, decidable, onCancel, onDiscard, onAccept }: ReviewButtonsProps) {
  return (
    <div className="flex justify-end gap-2">
      <button type="button" className={BUTTON} disabled={busy} onClick={onCancel}>
        {CANCEL_LABEL}
      </button>
      <button
        type="button"
        className={BUTTON}
        title={REVIEW_DISCARD_TITLE}
        disabled={busy || !decidable}
        onClick={onDiscard}
      >
        {DISCARD_LABEL}
      </button>
      <button
        type="button"
        className={BUTTON}
        title={REVIEW_ACCEPT_TITLE}
        disabled={busy || !decidable}
        onClick={onAccept}
      >
        {ACCEPT_LABEL}
      </button>
    </div>
  );
}
