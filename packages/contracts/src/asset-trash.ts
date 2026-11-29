import { z } from 'zod';
import { CountSchema, IdSchema } from './ipc-shared';
import { pageOf } from './paging';

// The asset trash, the asset merge and the same-name lookup: what the channels answer.

/** An asset in the trash as the trash screen lists it. */
export const TrashedAssetSchema = z.object({
  id: IdSchema,
  name: z.string(),
  typeId: IdSchema,
  deletedAt: z.iso.datetime(),
  /** The files still attached to the asset. */
  fileCount: CountSchema,
  /** The chosen or automatic cover; null without one. */
  coverFileId: IdSchema.nullable(),
});
/** An asset in the trash. */
export type TrashedAsset = z.infer<typeof TrashedAssetSchema>;

/** One page of trashed assets, newest deletion first. */
export const TrashedAssetListSchema = pageOf(TrashedAssetSchema);
/** One page of trashed assets. */
export type TrashedAssetList = z.infer<typeof TrashedAssetListSchema>;

/** The answer of `assets:purge`: whether the asset is gone, how many files could not be purged and whether a cancel stopped the run. */
export const AssetPurgeResultSchema = z.object({ purged: z.boolean(), failed: CountSchema, cancelled: z.boolean() });
/** The answer of `assets:purge`. */
export type AssetPurgeResult = z.infer<typeof AssetPurgeResultSchema>;

/** The answer of `assets:merge`: whether the source is gone, how many files moved and how many could not. */
export const AssetMergeResultSchema = z.object({
  merged: z.boolean(),
  moved: CountSchema,
  failed: CountSchema,
  cancelled: z.boolean(),
});
/** The answer of `assets:merge`. */
export type AssetMergeResult = z.infer<typeof AssetMergeResultSchema>;

/** The most live assets `assets:findByName` answers. */
export const ASSET_NAME_MATCH_LIMIT = 5;

/** The answer of `assets:findByName`: live assets whose name equals the typed one, at most five. */
export const AssetNameMatchesSchema = z.object({
  matches: z.array(z.object({ id: IdSchema, name: z.string() })).max(ASSET_NAME_MATCH_LIMIT),
});
/** The answer of `assets:findByName`. */
export type AssetNameMatches = z.infer<typeof AssetNameMatchesSchema>;
