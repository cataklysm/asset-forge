import { CAPTION_NOT_SUPPORTED_MESSAGE, type FileCaption } from '@assetforge/contracts';
import { InvalidOperationError } from './errors.js';
import type { CaptionRecord } from './ports/caption-repositories.js';
import type { WorkspaceSession } from './session.js';

// The caption use cases of one file: read, the owner's save, the kept Image to prompt text and the proposal.
// Stubs so far: every use case is refused.

/** The text the main process kept from the last Image to prompt of a file, with its record. */
export interface KeptCaptionText {
  /** The described file. */
  fileId: string;
  /** The answer as it was shown. */
  text: string;
  /** The provider entry's name, the model and the prompt's name of the request. */
  record: CaptionRecord;
}

/**
 * The caption and the proposal of a file, also of a trashed one.
 *
 * @param _session the open workspace
 * @param _fileId the file
 * @returns the caption view
 * @throws InvalidOperationError with `CAPTION_NOT_SUPPORTED_MESSAGE` (stub)
 */
export async function getCaption(_session: WorkspaceSession, _fileId: string): Promise<FileCaption> {
  throw new InvalidOperationError(CAPTION_NOT_SUPPORTED_MESSAGE);
}

/**
 * Stores the owner's text with the origin `manual`; an empty text after cleaning removes the caption.
 *
 * @param _session the open workspace
 * @param _request the file, the text and the `updatedAt` the editor started from
 * @returns the caption view after the save
 * @throws InvalidOperationError with `CAPTION_NOT_SUPPORTED_MESSAGE` (stub)
 */
export async function saveCaption(
  _session: WorkspaceSession,
  _request: { fileId: string; text: string; baseUpdatedAt: string | null },
): Promise<FileCaption> {
  throw new InvalidOperationError(CAPTION_NOT_SUPPORTED_MESSAGE);
}

/**
 * Stores the kept Image to prompt text with the origin `ai`.
 *
 * @param _session the open workspace
 * @param _kept the kept text with its file and record
 * @returns the caption view after the save
 * @throws InvalidOperationError with `CAPTION_NOT_SUPPORTED_MESSAGE` (stub)
 */
export async function saveDescribedCaption(_session: WorkspaceSession, _kept: KeptCaptionText): Promise<FileCaption> {
  throw new InvalidOperationError(CAPTION_NOT_SUPPORTED_MESSAGE);
}

/**
 * Replaces the caption with the proposal named by its creation time.
 *
 * @param _session the open workspace
 * @param _request the file and the proposal's creation time
 * @returns the caption view after the accept
 * @throws InvalidOperationError with `CAPTION_NOT_SUPPORTED_MESSAGE` (stub)
 */
export async function acceptCaptionProposal(
  _session: WorkspaceSession,
  _request: { fileId: string; createdAt: string },
): Promise<FileCaption> {
  throw new InvalidOperationError(CAPTION_NOT_SUPPORTED_MESSAGE);
}

/**
 * Deletes the proposal of a file; idempotent.
 *
 * @param _session the open workspace
 * @param _fileId the file
 * @returns the caption view after the discard
 * @throws InvalidOperationError with `CAPTION_NOT_SUPPORTED_MESSAGE` (stub)
 */
export async function discardCaptionProposal(_session: WorkspaceSession, _fileId: string): Promise<FileCaption> {
  throw new InvalidOperationError(CAPTION_NOT_SUPPORTED_MESSAGE);
}
