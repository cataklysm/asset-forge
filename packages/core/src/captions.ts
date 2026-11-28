import {
  CAPTION_CHANGED_MESSAGE,
  CAPTION_DESCRIBE_AGAIN_MESSAGE,
  CAPTION_NO_PROPOSAL_MESSAGE,
  CAPTION_NOT_SUPPORTED_MESSAGE,
  CAPTION_PROPOSAL_STALE_MESSAGE,
  CAPTION_TEXT_MAX,
  canCarryCaption,
  cleanCaptionText,
  type CaptionProposalView,
  type CaptionView,
  type FileCaption,
  type FileRecord,
} from '@assetforge/contracts';
import { InvalidOperationError, NotFoundError, ValidationFailedError } from './errors.js';
import { requireLiveFile, TRASHED_FILE_MESSAGE } from './file-trash.js';
import type {
  CaptionRecord,
  FileCaptionRows,
  StoredCaption,
  StoredCaptionProposal,
} from './ports/caption-repositories.js';
import type { WorkspaceSession } from './session.js';

// The caption use cases of one file: read, the owner's save, the kept Image to prompt text and the proposal.
// None of them reports to `JobEffects`: the owner's own writes reload through the list key.

/** The text the main process kept from the last Image to prompt of a file, with its record. */
export interface KeptCaptionText {
  /** The described file. */
  fileId: string;
  /** The answer as it was shown. */
  text: string;
  /** The provider entry's name, the model and the prompt's name of the request. */
  record: CaptionRecord;
}

/** A typed caption that is longer than a caption may be after cleaning. */
const CAPTION_TOO_LONG_MESSAGE = 'The caption is too long';

/** An unknown file, the same for every caption use case. */
const FILE_NOT_FOUND_MESSAGE = 'File not found';

/**
 * The file row.
 *
 * @param session the open workspace
 * @param fileId the file
 * @returns the file, also a trashed one
 * @throws NotFoundError for an unknown file
 */
async function requireFile(session: WorkspaceSession, fileId: string): Promise<FileRecord> {
  const file = await session.database.files.get(fileId);
  if (file === null) throw new NotFoundError(FILE_NOT_FOUND_MESSAGE);
  return file;
}

/**
 * A file a caption may be written to: outside the trash and a complete previewable image.
 *
 * @param session the open workspace
 * @param fileId the file
 * @returns resolves once the file passed
 * @throws NotFoundError for an unknown file; InvalidOperationError for a trashed file or one that cannot carry a
 *   caption
 */
async function requireCaptionable(session: WorkspaceSession, fileId: string): Promise<void> {
  const file = await requireFile(session, fileId);
  requireLiveFile(file);
  if (!canCarryCaption(file)) throw new InvalidOperationError(CAPTION_NOT_SUPPORTED_MESSAGE);
}

/**
 * The view of the stored rows.
 *
 * @param rows the caption and the proposal
 * @returns the view without the file ids
 */
function viewOf(rows: FileCaptionRows): FileCaption {
  const { caption, proposal } = rows;
  return {
    caption: caption === null ? null : captionViewOf(caption),
    proposal: proposal === null ? null : proposalViewOf(proposal),
  };
}

/**
 * The view of a stored caption.
 *
 * @param caption the stored caption
 * @returns the view without the file id
 */
function captionViewOf(caption: StoredCaption): CaptionView {
  const { text, origin, providerName, model, promptName, updatedAt } = caption;
  return { text, origin, providerName, model, promptName, updatedAt };
}

/**
 * The view of a stored proposal.
 *
 * @param proposal the stored proposal
 * @returns the view without the file id
 */
function proposalViewOf(proposal: StoredCaptionProposal): CaptionProposalView {
  const { text, providerName, model, promptName, createdAt } = proposal;
  return { text, providerName, model, promptName, createdAt };
}

/**
 * The view of what is stored for a file now.
 *
 * @param session the open workspace
 * @param fileId the file
 * @returns the caption view
 */
async function storedView(session: WorkspaceSession, fileId: string): Promise<FileCaption> {
  return viewOf(await session.database.captions.get(fileId));
}

/**
 * The caption and the proposal of a file, also of a trashed one.
 *
 * @param session the open workspace
 * @param fileId the file
 * @returns the caption view
 * @throws NotFoundError for an unknown file
 */
export async function getCaption(session: WorkspaceSession, fileId: string): Promise<FileCaption> {
  await requireFile(session, fileId);
  return storedView(session, fileId);
}

/**
 * The text of an owner's save as it is stored.
 *
 * @param text the typed text
 * @returns the cleaned text; null when nothing is left, which removes the caption
 * @throws ValidationFailedError for a text longer than `CAPTION_TEXT_MAX` after cleaning
 */
function savedTextOf(text: string): string | null {
  const cleaned = cleanCaptionText(text);
  if (cleaned.length > CAPTION_TEXT_MAX) throw new ValidationFailedError(CAPTION_TOO_LONG_MESSAGE);
  return cleaned === '' ? null : cleaned;
}

/**
 * Stores the owner's text with the origin `manual`; an empty text after cleaning removes the caption and its
 * proposal. Nothing is written when the stored caption is not the one the editor started from.
 *
 * @param session the open workspace
 * @param request the file, the text and the `updatedAt` the editor started from (null for none)
 * @returns the caption view after the save
 * @throws NotFoundError for an unknown file; ValidationFailedError for a text that is too long;
 *   InvalidOperationError for a trashed file, one that cannot carry a caption, or a caption changed meanwhile
 */
export async function saveCaption(
  session: WorkspaceSession,
  request: { fileId: string; text: string; baseUpdatedAt: string | null },
): Promise<FileCaption> {
  await requireCaptionable(session, request.fileId);
  const outcome = await session.database.captions.saveManual({
    fileId: request.fileId,
    text: savedTextOf(request.text),
    baseUpdatedAt: request.baseUpdatedAt,
    now: session.now().toISOString(),
  });
  if (outcome === 'changed') throw new InvalidOperationError(CAPTION_CHANGED_MESSAGE);
  refuseGoneFile(outcome);
  return storedView(session, request.fileId);
}

/**
 * Stores the kept Image to prompt text with the origin `ai` and its record; the proposal goes.
 *
 * @param session the open workspace
 * @param kept the kept text with its file and record
 * @returns the caption view after the save
 * @throws NotFoundError for an unknown file; InvalidOperationError for a trashed file, one that cannot carry a
 *   caption, or a kept text that is empty after cleaning (`CAPTION_DESCRIBE_AGAIN_MESSAGE`)
 */
export async function saveDescribedCaption(session: WorkspaceSession, kept: KeptCaptionText): Promise<FileCaption> {
  await requireCaptionable(session, kept.fileId);
  const text = cleanCaptionText(kept.text).slice(0, CAPTION_TEXT_MAX);
  if (text === '') throw new InvalidOperationError(CAPTION_DESCRIBE_AGAIN_MESSAGE);
  const outcome = await session.database.captions.saveAi({
    fileId: kept.fileId,
    text,
    record: kept.record,
    now: session.now().toISOString(),
  });
  refuseGoneFile(outcome);
  return storedView(session, kept.fileId);
}

/**
 * Turns a write that found the file trashed or gone into its error.
 *
 * @param outcome what the repository answered
 * @throws InvalidOperationError for `trashed`; NotFoundError for `missing`
 */
function refuseGoneFile(outcome: string): void {
  if (outcome === 'trashed') throw new InvalidOperationError(TRASHED_FILE_MESSAGE);
  if (outcome === 'missing') throw new NotFoundError(FILE_NOT_FOUND_MESSAGE);
}

/**
 * Replaces the caption with the proposal named by its creation time: its text with the origin `ai` and the
 * proposal's record. A mismatch keeps the proposal.
 *
 * @param session the open workspace
 * @param request the file and the proposal's creation time
 * @returns the caption view after the accept
 * @throws NotFoundError for an unknown file or without a proposal; InvalidOperationError for a trashed file or a
 *   proposal other than the one named
 */
export async function acceptCaptionProposal(
  session: WorkspaceSession,
  request: { fileId: string; createdAt: string },
): Promise<FileCaption> {
  await requireFile(session, request.fileId);
  const outcome = await session.database.captions.acceptProposal({
    fileId: request.fileId,
    createdAt: request.createdAt,
    now: session.now().toISOString(),
  });
  if (outcome === 'missing') throw new NotFoundError(CAPTION_NO_PROPOSAL_MESSAGE);
  if (outcome === 'trashed') throw new InvalidOperationError(TRASHED_FILE_MESSAGE);
  if (outcome === 'stale') throw new InvalidOperationError(CAPTION_PROPOSAL_STALE_MESSAGE);
  return storedView(session, request.fileId);
}

/**
 * Deletes the proposal of a file; no-op without one. A trashed file keeps its proposal for a restore.
 *
 * @param session the open workspace
 * @param fileId the file
 * @returns the caption view after the discard
 * @throws NotFoundError for an unknown file; InvalidOperationError for a trashed file
 */
export async function discardCaptionProposal(session: WorkspaceSession, fileId: string): Promise<FileCaption> {
  requireLiveFile(await requireFile(session, fileId));
  await session.database.captions.discardProposal(fileId);
  return storedView(session, fileId);
}
