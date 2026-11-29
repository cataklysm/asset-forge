import { z } from 'zod';
import { IpcErrorSchema } from './errors';
import { MAX_BATCH_IDS } from './files';
import { CountSchema, IdSchema } from './ipc-shared';

// The one running asset merge or purge, and the asset batch: what the channels answer.

/** The progress of the one running asset merge or purge, counted in files. */
export const AssetOperationProgressSchema = z.object({
  kind: z.enum(['merge', 'purge']),
  /** The source asset of a merge, or the asset being purged. */
  assetId: IdSchema,
  done: CountSchema,
  total: CountSchema,
  cancelling: z.boolean(),
});
/** The progress of a merge or purge. */
export type AssetOperationProgress = z.infer<typeof AssetOperationProgressSchema>;

/** The answer of `assets:cancelOperation`: whether a running operation was marked as cancelling. */
export const AssetCancelResultSchema = z.object({ cancelling: z.boolean() });
/** The answer of `assets:cancelOperation`. */
export type AssetCancelResult = z.infer<typeof AssetCancelResultSchema>;

/** The assets of a batch: 1 to `MAX_BATCH_IDS` distinct ids. */
export const AssetIdsSchema = z
  .array(IdSchema)
  .min(1)
  .max(MAX_BATCH_IDS)
  .refine((ids) => new Set(ids).size === ids.length, { message: 'The asset ids must be distinct' });

/** One result per requested asset, in request order: the error of that asset, or null when it was trashed. */
export const AssetBatchResultSchema = z.object({
  items: z.array(z.object({ assetId: IdSchema, error: IpcErrorSchema.nullable() })),
});
/** The answer of a per-item asset batch. */
export type AssetBatchResult = z.infer<typeof AssetBatchResultSchema>;
