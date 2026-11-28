import type { FileCaption } from '@assetforge/contracts';

// The state of the caption editor of the file detail dialog, as pure functions.

/** What the caption editor holds for one file. */
export interface CaptionEditorState {
  /** The file the state belongs to; a state of another file counts as not loaded. */
  fileId: string;
  /** The caption and proposal last read or saved; null until the first read answered. */
  loaded: FileCaption | null;
  /** The text in the field. */
  text: string;
  /** True while a save runs. */
  saving: boolean;
  /** The message of the last failed read, save or copy; null without one. */
  error: string | null;
}

/**
 * The state of a file before its caption was read.
 *
 * @param fileId the file
 * @returns an empty, not loaded state
 */
export function initialCaptionState(fileId: string): CaptionEditorState {
  return { fileId, loaded: null, text: '', saving: false, error: null };
}

/**
 * The stored text the field started from.
 *
 * @param loaded the caption and proposal; null before the first read
 * @returns the caption's text, or '' without one
 */
export function storedText(loaded: FileCaption | null): string {
  return loaded?.caption?.text ?? '';
}

/**
 * Whether the field holds text that is not saved.
 *
 * @param state the editor's state
 * @returns true when the text differs from the stored caption
 */
export function isDirty(state: CaptionEditorState): boolean {
  return state.text !== storedText(state.loaded);
}

/**
 * A read answered: the field follows it only while it holds no unsaved text.
 *
 * @param state the editor's state
 * @param loaded the answer
 * @returns the new state; the unchanged one while dirty or saving
 */
export function withRead(state: CaptionEditorState, loaded: FileCaption): CaptionEditorState {
  if (state.saving || isDirty(state)) return state;
  return { ...state, loaded, text: storedText(loaded), error: null };
}

/**
 * A save or another write of the owner answered: the field shows what is stored now.
 *
 * @param state the editor's state
 * @param loaded the answer
 * @returns the new state
 */
export function withWritten(state: CaptionEditorState, loaded: FileCaption): CaptionEditorState {
  return { ...state, loaded, text: storedText(loaded), saving: false, error: null };
}

/**
 * A save was refused because the caption changed in the meantime and the stored one was read again: the base (stamp,
 * origin mark, proposal) follows it, the typed text and the message stay, so the next Save is sent against it.
 *
 * @param state the editor's state
 * @param loaded the caption and proposal read after the refusal
 * @returns the new state
 */
export function withRebased(state: CaptionEditorState, loaded: FileCaption): CaptionEditorState {
  return { ...state, loaded };
}

/**
 * The base of a save: the `updatedAt` of the caption the field started from.
 *
 * @param state the editor's state
 * @returns the time, or null without a caption
 */
export function saveBase(state: CaptionEditorState): string | null {
  return state.loaded?.caption?.updatedAt ?? null;
}
