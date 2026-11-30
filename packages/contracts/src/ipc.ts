import { z } from 'zod';
import { duplicateChannels } from './ipc-duplicates';
import type { IpcError } from './errors';
import { analysisChannels } from './ipc-analysis';
import { analysisPromptChannels } from './ipc-analysis-prompts';
import { assetChannels } from './ipc-assets';
import { backupChannels } from './ipc-backup';
import { captionChannels } from './ipc-captions';
import { changeChannels } from './ipc-changes';
import { dialogChannels } from './ipc-dialogs';
import { fileChannels } from './ipc-files';
import { fileSetChannels } from './asset-file-sets';
import { generationChannels } from './ipc-generations';
import { importChannels } from './ipc-import';
import { jobChannels } from './ipc-jobs';
import { projectChannels } from './ipc-projects';
import { promptChannels } from './ipc-prompts';
import { providerChannels } from './ipc-providers';
import { siteChannels } from './ipc-sites';
import { tagChannels } from './ipc-tags';
import { trainingSetChannels } from './ipc-training-sets';
import { trashChannels } from './ipc-trash';
import { workflowChannels } from './ipc-workflows';
import { workspaceChannels } from './ipc-workspace';

export { MAX_CHOSEN_IDS } from './ipc-shared';

/** What the preload hands back for every call: the answer, or the error the main process forwarded. */
export type IpcResult<T> = { ok: true; value: T } | { ok: false; error: IpcError };

/**
 * Every IPC channel with the schema of its request and its answer. The main process validates each request
 * against it; the families live in the `ipc-*.ts` files, and a channel name is unique across them.
 */
export const ipcContract = {
  ...duplicateChannels,
  ...workspaceChannels,
  ...backupChannels,
  ...importChannels,
  ...siteChannels,
  ...fileChannels,
  ...fileSetChannels,
  ...trashChannels,
  ...assetChannels,
  ...projectChannels,
  ...tagChannels,
  ...workflowChannels,
  ...providerChannels,
  ...generationChannels,
  ...promptChannels,
  ...analysisPromptChannels,
  ...analysisChannels,
  ...captionChannels,
  ...trainingSetChannels,
  ...jobChannels,
  ...changeChannels,
  ...dialogChannels,
} as const satisfies Record<string, { request: z.ZodType; response: z.ZodType }>;

/** The name of an IPC channel. */
export type IpcChannel = keyof typeof ipcContract;
/** The parsed request of a channel. */
export type IpcRequest<C extends IpcChannel> = z.infer<(typeof ipcContract)[C]['request']>;
/** The parsed answer of a channel. */
export type IpcResponse<C extends IpcChannel> = z.infer<(typeof ipcContract)[C]['response']>;
