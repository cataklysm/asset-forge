import { z } from 'zod';
import { FileIdsSchema } from './files';
import { CountSchema, IdSchema, type ChannelContracts } from './ipc-shared';

/** A set is a named grouping of files within one asset, independent of roles and tags. */
export const AssetFileSetSchema = z.object({
  id: IdSchema,
  assetId: IdSchema,
  name: z.string(),
  createdAt: z.iso.datetime(),
  fileCount: CountSchema,
});
/** A named asset-local grouping and its live member count. */
export type AssetFileSet = z.infer<typeof AssetFileSetSchema>;
/** Names are trimmed and limited before they reach storage. */
export const FileSetNameSchema = z.string().trim().min(1).max(120);
const members = z.object({ setId: IdSchema, fileIds: FileIdsSchema });

/** Asset-scoped file grouping channels. Membership is many-to-many. */
export const fileSetChannels = {
  'fileSets:list': { request: z.object({ assetId: IdSchema }), response: z.array(AssetFileSetSchema) },
  'fileSets:create': {
    request: z.object({ assetId: IdSchema, name: FileSetNameSchema }),
    response: AssetFileSetSchema,
  },
  'fileSets:rename': { request: z.object({ setId: IdSchema, name: FileSetNameSchema }), response: AssetFileSetSchema },
  'fileSets:delete': { request: z.object({ setId: IdSchema }), response: z.object({}) },
  'fileSets:addFiles': { request: members, response: z.object({ changed: CountSchema }) },
  'fileSets:removeFiles': { request: members, response: z.object({ changed: CountSchema }) },
} as const satisfies ChannelContracts;
/** Channels that browse or mutate asset-local file sets. */
export type FileSetChannel = keyof typeof fileSetChannels;
