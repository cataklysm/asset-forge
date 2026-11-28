import { useState } from 'react';
import { CAPTION_TEXT_MAX, type CaptionView } from '@assetforge/contracts';
import type { CaptionEditor } from '../hooks/useCaptionEditor';
import {
  CAPTION_AI_LABEL,
  CAPTION_COPY_TITLE,
  CAPTION_GENERATE_LABEL,
  CAPTION_HEADING,
  CAPTION_MANUAL_LABEL,
  CAPTION_MANUAL_TITLE,
  CAPTION_SAVE_TITLE,
  CAPTION_TITLE,
  COPY_FAILED_MESSAGE,
  COPY_LABEL,
  REVIEW_CAPTION_LABEL,
  RETRY_LABEL,
  REVIEW_CAPTION_TITLE,
  SAVE_LABEL,
  captionAiTitle,
} from '../labels';
import { AI_CHIP, ALERT, BUTTON, CHIP, PANEL_TITLE, TEXTAREA } from '../ui';

// The caption section of the file detail dialog: the text field, Save, Copy, the origin mark, Generate and, while a
// proposal waits, Review caption.

/** The props of the caption section. */
interface CaptionSectionProps {
  /** The editor of the shown file. */
  editor: CaptionEditor;
  /** A file in the trash: the text is read-only and only Copy is offered. */
  trashed: boolean;
  /** Opens the caption start dialog for the shown file; absent offers no Generate. */
  onGenerate?(): void;
  /** Why Generate cannot be used (e.g. no provider); null when it can. */
  generateBlocked: string | null;
  /** Opens the review of the waiting proposal; absent offers no Review caption. */
  onReview?(): void;
}

/**
 * The origin mark of the stored caption.
 *
 * @param props the caption
 * @returns `AI` in the AI colour with the record in the tooltip, or `Manual`
 */
function OriginMark({ caption }: { caption: CaptionView }) {
  return caption.origin === 'ai' ? (
    <span className={AI_CHIP} title={captionAiTitle(caption)}>
      {CAPTION_AI_LABEL}
    </span>
  ) : (
    <span className={CHIP} title={CAPTION_MANUAL_TITLE}>
      {CAPTION_MANUAL_LABEL}
    </span>
  );
}

/**
 * The caption section.
 *
 * @param props the editor, the trash flag and the Generate and Review callbacks
 * @returns the section
 */
export function CaptionSection({ editor, trashed, onGenerate, generateBlocked, onReview }: CaptionSectionProps) {
  const [copyFailed, setCopyFailed] = useState(false);
  const { caption, proposal, text } = editor;
  // A copy that works drops the message of an earlier one that failed.
  const copy = () => void navigator.clipboard.writeText(text).then(...copyOutcome(setCopyFailed));
  const error = editor.error ?? (copyFailed ? COPY_FAILED_MESSAGE : null);
  return (
    <section aria-label={CAPTION_HEADING} className="space-y-2">
      <div className="flex items-center gap-2">
        <h3 className={PANEL_TITLE}>{CAPTION_HEADING}</h3>
        {caption !== null && <OriginMark caption={caption} />}
      </div>
      <textarea
        aria-label={CAPTION_HEADING}
        className={`${TEXTAREA} w-full text-sm`}
        value={text}
        maxLength={CAPTION_TEXT_MAX}
        readOnly={trashed}
        disabled={!editor.loaded || editor.saving}
        onChange={(event) => editor.setText(event.target.value)}
      />
      {error !== null && <CaptionError message={error} onRetry={editor.loaded ? undefined : editor.reload} />}
      <CaptionButtons
        editor={editor}
        trashed={trashed}
        onGenerate={onGenerate}
        generateBlocked={generateBlocked}
        onReview={proposal === null ? undefined : onReview}
        onCopy={copy}
      />
    </section>
  );
}

/**
 * The section's failure text; while nothing is loaded (the first read failed) Retry beside it reads again.
 *
 * @param props the text and the retry; absent once a caption is loaded
 * @returns the alert, with Retry while nothing is loaded
 */
function CaptionError({ message, onRetry }: { message: string; onRetry: (() => void) | undefined }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <p role="alert" className={ALERT}>
        {message}
      </p>
      {onRetry !== undefined && (
        <button type="button" className={BUTTON} onClick={onRetry}>
          {RETRY_LABEL}
        </button>
      )}
    </div>
  );
}

/**
 * The two outcomes of a copy to the clipboard.
 *
 * @param setCopyFailed records whether the copy failed
 * @returns the handlers for success and failure
 */
function copyOutcome(setCopyFailed: (failed: boolean) => void): [() => void, () => void] {
  return [() => setCopyFailed(false), () => setCopyFailed(true)];
}

/**
 * The buttons below the field: Save, Copy, Generate and Review caption; in the trash only Copy.
 *
 * @param props the section's props without a waiting proposal's review, and the copy action
 * @returns the button row
 */
function CaptionButtons({
  editor,
  trashed,
  onGenerate,
  generateBlocked,
  onReview,
  onCopy,
}: CaptionSectionProps & { onCopy(): void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {!trashed && (
        <button
          type="button"
          className={BUTTON}
          title={CAPTION_SAVE_TITLE}
          disabled={!editor.dirty || editor.saving}
          onClick={() => void editor.save()}
        >
          {SAVE_LABEL}
        </button>
      )}
      <button
        type="button"
        className={BUTTON}
        title={CAPTION_COPY_TITLE}
        disabled={editor.text === ''}
        onClick={onCopy}
      >
        {COPY_LABEL}
      </button>
      {!trashed && onGenerate !== undefined && (
        <button
          type="button"
          className={BUTTON}
          title={generateBlocked ?? CAPTION_TITLE}
          disabled={generateBlocked !== null}
          onClick={onGenerate}
        >
          {CAPTION_GENERATE_LABEL}
        </button>
      )}
      {!trashed && onReview !== undefined && (
        <button type="button" className={BUTTON} title={REVIEW_CAPTION_TITLE} onClick={onReview}>
          {REVIEW_CAPTION_LABEL}
        </button>
      )}
    </div>
  );
}
