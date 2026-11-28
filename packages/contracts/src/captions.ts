import { z } from 'zod';
import type { FileRecord } from './files';
import { CountSchema } from './ipc-shared';
import { ModelNameSchema } from './provider-ref';

/** Longest caption, after the trim and the removal of control characters. */
export const CAPTION_TEXT_MAX = 8000;

/**
 * Longest caption a save may send before cleaning. Padding and control characters may take a text past
 * `CAPTION_TEXT_MAX`; the core checks the cleaned text against that limit (`validation_failed`).
 */
export const CAPTION_RAW_TEXT_MAX = 2 * CAPTION_TEXT_MAX;

/** `ai` was written by a vision provider, `manual` was saved by the owner (also when it started as an AI text). */
export const CaptionOriginSchema = z.enum(['ai', 'manual']);
/** Who wrote a caption. */
export type CaptionOrigin = z.infer<typeof CaptionOriginSchema>;

/** Every control character except line feed and tab, which a caption keeps. */
const REMOVED_CONTROL = /[^\P{Cc}\n\t]/gu;

/**
 * Cleans a caption as it is stored: control characters other than line feed and tab removed, then trimmed. An empty
 * result means no caption.
 *
 * @param text the typed text or the provider's answer
 * @returns the cleaned text; not cut at `CAPTION_TEXT_MAX`
 */
export function cleanCaptionText(text: string): string {
  return text.replace(REMOVED_CONTROL, '').trim();
}

/**
 * Whether a file can carry a caption: a complete raster image Sharp reads. The trash is a separate rule.
 *
 * @param file the file's previewable flag and import status
 * @returns true for a complete previewable file
 */
export function canCarryCaption(file: Pick<FileRecord, 'previewable' | 'status'>): boolean {
  return file.previewable && file.status === 'complete';
}

/**
 * A caption as the renderer sends it: 0 to `CAPTION_RAW_TEXT_MAX` characters as typed; empty after cleaning removes
 * the caption, and longer than `CAPTION_TEXT_MAX` after cleaning is refused by the core.
 */
export const CaptionTextSchema = z.string().max(CAPTION_RAW_TEXT_MAX);

/** The caption of a file; the record of provider, model and prompt is set only on an AI caption. */
export const CaptionViewSchema = z.object({
  text: z.string().min(1).max(CAPTION_TEXT_MAX),
  origin: CaptionOriginSchema,
  providerName: z.string().nullable(),
  model: ModelNameSchema.nullable(),
  promptName: z.string().nullable(),
  updatedAt: z.iso.datetime(),
});
/** The caption of a file. */
export type CaptionView = z.infer<typeof CaptionViewSchema>;

/** A provider's caption waiting for the owner because the file has a manual caption. */
export const CaptionProposalViewSchema = z.object({
  text: z.string().min(1).max(CAPTION_TEXT_MAX),
  providerName: z.string(),
  model: ModelNameSchema,
  promptName: z.string(),
  createdAt: z.iso.datetime(),
});
/** A waiting caption proposal. */
export type CaptionProposalView = z.infer<typeof CaptionProposalViewSchema>;

/** The caption and the waiting proposal of one file. */
export const FileCaptionSchema = z.object({
  caption: CaptionViewSchema.nullable(),
  proposal: CaptionProposalViewSchema.nullable(),
});
/** The answer of every `captions:*` channel that names one file. */
export type FileCaption = z.infer<typeof FileCaptionSchema>;

/** What `captions:enqueue` of a target would do, as disjoint file counts. */
export const CaptionPreviewSchema = z.object({
  toCaption: CountSchema,
  toReplace: CountSchema,
  toPropose: CountSchema,
  alreadyCaptioned: CountSchema,
  alreadyQueued: CountSchema,
  notAnalysable: CountSchema,
});
/** The answer of `captions:preview`. */
export type CaptionPreview = z.infer<typeof CaptionPreviewSchema>;

/** Counts, not a per-file list: a filter target can cover a whole workspace. */
export const EnqueueCaptionResultSchema = z.object({
  enqueued: CountSchema,
  skipped: z.object({
    notFound: CountSchema,
    notAnalysable: CountSchema,
    alreadyQueued: CountSchema,
    alreadyCaptioned: CountSchema,
  }),
});
/** The answer of `captions:enqueue`. */
export type EnqueueCaptionResult = z.infer<typeof EnqueueCaptionResultSchema>;

/** A save whose base is not the stored caption. */
export const CAPTION_CHANGED_MESSAGE = 'This caption was changed in the meantime';
/** `captions:saveDescribed` without a kept Image to prompt text for the file. */
export const CAPTION_DESCRIBE_AGAIN_MESSAGE = 'Run Image to prompt again';
/** A file that is not a complete previewable image. */
export const CAPTION_NOT_SUPPORTED_MESSAGE = 'This file cannot carry a caption';
/** Accepting a proposal that does not exist. */
export const CAPTION_NO_PROPOSAL_MESSAGE = 'The file has no caption proposal';
/** Accepting a proposal whose creation time is not the stored one. */
export const CAPTION_PROPOSAL_STALE_MESSAGE = 'The caption proposal is out of date';
