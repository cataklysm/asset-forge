import { useRef, useState, type MutableRefObject } from 'react';
import { call, messageOf } from '../api';
import { noteCaptionWritten } from '../caption-written';
import {
  REPLACE_CAPTION_LABEL,
  REPLACE_CAPTION_QUESTION,
  SAVE_AS_CAPTION_LABEL,
  SAVE_AS_CAPTION_TITLE,
  SAVED_AS_CAPTION_TITLE,
} from '../labels';
import { BUTTON } from '../ui';
import { ConfirmDialog } from './ConfirmDialog';

// "Save as caption" of Image to prompt: the main process stores the text it answered last for the file; the renderer
// sends only the file id.

/** The props of `SaveAsCaption`. */
interface Props {
  /** The described file. */
  fileId: string;
  /** True while no answer is shown or a describe runs. */
  disabled: boolean;
  /** Shows a failure (e.g. `Run Image to prompt again`); null drops the last one. */
  onError(message: string | null): void;
  /** Called once the text was stored. */
  onSaved(): void;
}

/** What the steps set and tell. */
interface SaveEffects {
  busyRef: MutableRefObject<boolean>;
  setBusy(busy: boolean): void;
  setConfirming(confirming: boolean): void;
  onError(message: string | null): void;
  onSaved(): void;
}

/**
 * Runs one step of Save as caption with the busy flag set; a failure is shown.
 *
 * @param effects the setters and handlers
 * @param step the step
 * @returns resolves once done; never rejects
 */
async function guarded(effects: SaveEffects, step: () => Promise<void>): Promise<void> {
  if (effects.busyRef.current) return;
  effects.busyRef.current = true;
  effects.setBusy(true);
  effects.onError(null);
  try {
    await step();
  } catch (error) {
    effects.onError(messageOf(error));
  } finally {
    effects.busyRef.current = false;
    effects.setBusy(false);
  }
}

/**
 * Stores the described text as the caption.
 *
 * @param effects the setters and handlers
 * @param fileId the file
 * @returns resolves once stored; rejects with the refusal
 */
async function store(effects: SaveEffects, fileId: string): Promise<void> {
  effects.setConfirming(false);
  await call('captions:saveDescribed', { fileId });
  noteCaptionWritten(fileId);
  effects.onSaved();
}

/**
 * Reads the caption first: an existing one is replaced only after the question, none is stored at once.
 *
 * @param effects the setters and handlers
 * @param fileId the file
 * @returns resolves once done; rejects with the failure
 */
async function askOrStore(effects: SaveEffects, fileId: string): Promise<void> {
  const { caption } = await call('captions:get', { fileId });
  if (caption !== null) effects.setConfirming(true);
  else await store(effects, fileId);
}

/**
 * The Save as caption button and its question before an existing caption is replaced. After a save it stays disabled
 * until the next describe (which disables it) has answered.
 *
 * @param props the file, whether it is disabled and the handlers
 * @returns the button and the question
 */
export function SaveAsCaption({ fileId, disabled, onError, onSaved }: Props) {
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [saved, setSaved] = useState(false);
  const busyRef = useRef(false);
  // A new describe disables the button: its answer can be saved again.
  if (disabled && saved) setSaved(false);
  const effects: SaveEffects = {
    busyRef,
    setBusy,
    setConfirming,
    onError,
    onSaved: () => {
      setSaved(true);
      onSaved();
    },
  };
  return (
    <>
      <button
        type="button"
        className={BUTTON}
        disabled={disabled || busy || saved}
        title={saved ? SAVED_AS_CAPTION_TITLE : SAVE_AS_CAPTION_TITLE}
        onClick={() => void guarded(effects, () => askOrStore(effects, fileId))}
      >
        {SAVE_AS_CAPTION_LABEL}
      </button>
      <ConfirmDialog
        open={confirming}
        title={REPLACE_CAPTION_QUESTION}
        confirmLabel={REPLACE_CAPTION_LABEL}
        busy={busy}
        onConfirm={() => void guarded(effects, () => store(effects, fileId))}
        onCancel={() => setConfirming(false)}
      />
    </>
  );
}
