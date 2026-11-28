import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import {
  canCarryCaption,
  type CaptionProposalView,
  type CaptionView,
  type Changes,
  type FileCaption,
  type FileRecord,
} from '@assetforge/contracts';
import { call, describeError } from '../api';
import {
  initialCaptionState,
  isDirty,
  saveBase,
  withRead,
  withWritten,
  type CaptionEditorState,
} from '../caption-editor-state';
import { useCaptionWritten } from '../caption-written';
import { useChanges } from '../jobs-context';

// The caption editor of the file detail dialog: reads the caption of the shown file, holds the typed text and saves
// it; an in-place update never replaces unsaved text.

/** What the caption section and the dialog's leave guard use. */
export interface CaptionEditor {
  /** The text in the field. */
  text: string;
  /** Changes the text in the field. */
  setText(text: string): void;
  /** True while the field holds text that is not saved. */
  dirty: boolean;
  /** True once the first read of the shown file answered. */
  loaded: boolean;
  /** True while a save runs. */
  saving: boolean;
  /** The message of the last failed read or save; null without one. */
  error: string | null;
  /** The stored caption; null without one. */
  caption: CaptionView | null;
  /** The waiting proposal; null without one. */
  proposal: CaptionProposalView | null;
  /** Saves the text (an empty one removes the caption); does nothing while clean or saving. */
  save(): Promise<void>;
  /** Reads the caption again; the field follows only while it holds no unsaved text. */
  reload(): void;
  /** Shows a caption the owner wrote elsewhere (accept, discard): replaces the field's text. */
  applied(loaded: FileCaption): void;
  /** Drops the unsaved text. */
  discard(): void;
}

/** What the module-level steps change. */
interface EditorEffects {
  /** The state setter. */
  setState: Dispatch<SetStateAction<CaptionEditorState>>;
  /** The number of the read whose answer is still wanted. */
  reads: { current: number };
}

/**
 * Applies a change to the state only while it belongs to the file.
 *
 * @param effects the setter
 * @param fileId the file the change belongs to
 * @param change the change
 */
function forFile(effects: EditorEffects, fileId: string, change: (state: CaptionEditorState) => CaptionEditorState) {
  effects.setState((state) => (state.fileId === fileId ? change(state) : state));
}

/**
 * Reads the caption of a file; only the answer of the latest read is applied.
 *
 * @param fileId the file
 * @param effects the setter and the read counter
 * @returns resolves once applied; never rejects
 */
async function readCaption(fileId: string, effects: EditorEffects): Promise<void> {
  const read = ++effects.reads.current;
  try {
    const loaded = await call('captions:get', { fileId });
    if (effects.reads.current === read) forFile(effects, fileId, (state) => withRead(state, loaded));
  } catch (error: unknown) {
    if (effects.reads.current === read)
      forFile(effects, fileId, (state) => ({ ...state, error: describeError(error) }));
  }
}

/**
 * Saves the text against the caption it started from; a refusal keeps the text and shows the message. Nothing is
 * sent while a save runs, before the caption was read or when the text is unchanged.
 *
 * @param state the state the save starts from
 * @param effects the setter and the read counter
 * @returns resolves once applied; never rejects
 */
async function saveCaption(state: CaptionEditorState, effects: EditorEffects): Promise<void> {
  if (state.saving || state.loaded === null || !isDirty(state)) return;
  const { fileId, text } = state;
  // A read still in flight answered before this save and must not overwrite its result.
  effects.reads.current++;
  forFile(effects, fileId, (current) => ({ ...current, saving: true, error: null }));
  try {
    const loaded = await call('captions:save', { fileId, text, baseUpdatedAt: saveBase(state) });
    forFile(effects, fileId, (current) => withWritten(current, loaded));
  } catch (error: unknown) {
    forFile(effects, fileId, (current) => ({ ...current, saving: false, error: describeError(error) }));
  }
}

/**
 * The caption editor of the shown file. A file that cannot carry a caption is never read.
 *
 * @param file the shown record
 * @returns the editor
 */
export function useCaptionEditor(file: FileRecord): CaptionEditor {
  const fileId = file.id;
  const carries = canCarryCaption(file);
  const [stored, setState] = useState<CaptionEditorState>(() => initialCaptionState(fileId));
  // The state of another file is left behind when the dialog steps on.
  const state = stored.fileId === fileId ? stored : initialCaptionState(fileId);
  const reads = useRef(0);
  const effects = useRef<EditorEffects>({ setState, reads }).current;
  const latest = useRef(state);
  latest.current = state;

  useEffect(() => {
    setState(initialCaptionState(fileId));
    if (carries) void readCaption(fileId, effects);
  }, [fileId, carries, effects]);

  const reload = useCallback(() => {
    if (carries) void readCaption(fileId, effects);
  }, [fileId, carries, effects]);

  // A job that changed the file reads its caption again, but never over unsaved text.
  useChanges((changes: Changes) => {
    const current = latest.current;
    if (!carries || current.saving || isDirty(current)) return;
    if (changes.reset || changes.fileIds.includes(fileId)) reload();
  });
  // So does a caption written in another dialog (Save as caption), under the same rule.
  useCaptionWritten((written) => {
    const current = latest.current;
    if (written === fileId && carries && !current.saving && !isDirty(current)) reload();
  });

  return {
    text: state.text,
    setText: (text) => forFile(effects, fileId, (current) => ({ ...current, text })),
    dirty: isDirty(state),
    loaded: state.loaded !== null,
    saving: state.saving,
    error: state.error,
    caption: state.loaded?.caption ?? null,
    proposal: state.loaded?.proposal ?? null,
    save: () => saveCaption(latest.current, effects),
    reload,
    applied: (loaded) => forFile(effects, fileId, (current) => withWritten(current, loaded)),
    discard: () => forFile(effects, fileId, (current) => ({ ...current, text: current.loaded?.caption?.text ?? '' })),
  };
}
