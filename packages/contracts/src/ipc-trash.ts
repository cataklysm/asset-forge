import { z } from 'zod';
import { AssetPurgeResultSchema, TrashedAssetListSchema } from './asset-trash';
import { EmptyTrashResultSchema, FileBatchResultSchema, FileIdsSchema, TrashSummarySchema } from './files';
import { AssetSchema } from './library';
import { type ChannelContracts, EmptyRequestSchema, IdSchema } from './ipc-shared';
import { PageRequestSchema } from './paging';

/** The trash channels: moving files to the trash, restoring and purging them, and emptying the trash. */
export const trashChannels = {
  /** Moves each complete file to the trash and removes each failed file outright; per item, in request order. */
  'files:trashMany': {
    request: z.object({ fileIds: FileIdsSchema }),
    response: FileBatchResultSchema,
  },
  /** Moves each trashed file back to its asset and role, or to the inbox; per item. */
  'files:restoreMany': {
    request: z.object({ fileIds: FileIdsSchema }),
    response: FileBatchResultSchema,
  },
  /** Removes each trashed file for good; per item, a purged item carries neither file nor error. */
  'files:purgeMany': {
    request: z.object({ fileIds: FileIdsSchema }),
    response: FileBatchResultSchema,
  },
  /** Moves an asset to the trash; its files stay attached. */
  'assets:trash': {
    request: z.object({ assetId: IdSchema }),
    response: z.null(),
  },
  /** Takes a trashed asset out of the trash. */
  'assets:restore': {
    request: z.object({ assetId: IdSchema }),
    response: AssetSchema,
  },
  /** Removes a trashed asset for good, with its files. */
  'assets:purge': {
    request: z.object({ assetId: IdSchema }),
    response: AssetPurgeResultSchema,
  },
  /** One page of the trashed assets, newest deletion first. */
  'assets:listTrashed': {
    request: PageRequestSchema,
    response: TrashedAssetListSchema,
  },
  'trash:empty': {
    request: EmptyRequestSchema,
    response: EmptyTrashResultSchema,
  },
  'trash:summary': {
    request: EmptyRequestSchema,
    response: TrashSummarySchema,
  },
} as const satisfies ChannelContracts;
