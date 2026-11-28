import { z } from 'zod';
import { AnalysisTargetSchema } from './analysis';
import { CaptionPreviewSchema, CaptionTextSchema, EnqueueCaptionResultSchema, FileCaptionSchema } from './captions';
import { ModelNameSchema, ProviderIdSchema } from './provider-ref';
import { type ChannelContracts, IdSchema } from './ipc-shared';

/** The caption channels: one file's caption and proposal, and the caption jobs. All need an open workspace. */
export const captionChannels = {
  /** The caption and the waiting proposal of a file, also of a trashed one. */
  'captions:get': {
    request: z.object({ fileId: IdSchema }),
    response: FileCaptionSchema,
  },
  /**
   * Saves the owner's text with the origin `manual`; an empty text after cleaning removes the caption.
   * `baseUpdatedAt` is the `updatedAt` of the caption the editor started from (null for none); when the stored
   * caption differs nothing is written (`invalid_operation`).
   */
  'captions:save': {
    request: z.object({ fileId: IdSchema, text: CaptionTextSchema, baseUpdatedAt: z.iso.datetime().nullable() }),
    response: FileCaptionSchema,
  },
  /**
   * Stores the text the main process kept from the last `analysis:describe` of this file, with the origin `ai`.
   * Strict: the renderer never sends a text.
   */
  'captions:saveDescribed': {
    request: z.object({ fileId: IdSchema }).strict(),
    response: FileCaptionSchema,
  },
  /** Replaces the caption with the proposal named by its creation time; a mismatch keeps the proposal. */
  'captions:acceptProposal': {
    request: z.object({ fileId: IdSchema, createdAt: z.iso.datetime() }),
    response: FileCaptionSchema,
  },
  /** Idempotent. */
  'captions:discardProposal': {
    request: z.object({ fileId: IdSchema }),
    response: FileCaptionSchema,
  },
  /** What `captions:enqueue` of this target would do, as counts; the provider is resolved but not counted with. */
  'captions:preview': {
    request: z.object({
      target: AnalysisTargetSchema,
      providerId: ProviderIdSchema.optional(),
      force: z.boolean(),
    }),
    response: CaptionPreviewSchema,
  },
  /**
   * One caption job per file that the start takes; the others are counted as skipped. Without `promptId` the caption
   * prompt used last runs, otherwise the first one.
   */
  'captions:enqueue': {
    request: z.object({
      target: AnalysisTargetSchema,
      providerId: ProviderIdSchema.optional(),
      model: ModelNameSchema,
      promptId: IdSchema.optional(),
      force: z.boolean(),
    }),
    response: EnqueueCaptionResultSchema,
  },
} as const satisfies ChannelContracts;

/** The name of a caption channel. */
export type CaptionChannel = keyof typeof captionChannels;
