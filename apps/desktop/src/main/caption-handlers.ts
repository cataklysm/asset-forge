import { CAPTION_NOT_SUPPORTED_MESSAGE, type CaptionChannel } from '@assetforge/contracts';
import { InvalidOperationError, type WorkspaceManager } from '@assetforge/core';
import type { AnalysisPromptStore } from './analysis-prompts.js';
import type { DescribeController } from './describe-controller.js';
import type { IpcHandlers } from './ipc.js';
import type { JobHost } from './job-host.js';
import type { ProviderStore } from './provider-store.js';

// Kept free of Electron imports. Every channel needs an open workspace and runs inside `manager.read`, so without
// one it answers no_workspace_open. Stubs so far: inside the read every channel is refused.

/** What the caption channels work with. */
export interface CaptionHandlerDependencies {
  /** The workspace manager. */
  manager: WorkspaceManager;
  /** The job host the queued caption jobs run on. */
  jobs: JobHost;
  /** Keeps the answer of the last Image2Prompt request of a file. */
  describe: DescribeController;
  /** The analysis prompts, among them the caption prompts. */
  prompts: AnalysisPromptStore;
  /** The provider entries. */
  providers: ProviderStore;
}

/**
 * Builds the `captions:*` channels.
 *
 * @param dependencies what the channels work with
 * @returns one handler per channel
 */
export function createCaptionHandlers(dependencies: CaptionHandlerDependencies): Pick<IpcHandlers, CaptionChannel> {
  const { manager } = dependencies;
  return {
    'captions:get': () => manager.read(refuse),
    'captions:save': () => manager.read(refuse),
    'captions:saveDescribed': () => manager.read(refuse),
    'captions:acceptProposal': () => manager.read(refuse),
    'captions:discardProposal': () => manager.read(refuse),
    'captions:preview': () => manager.read(refuse),
    'captions:enqueue': () => manager.read(refuse),
  };
}

/**
 * The stub body of every caption channel.
 *
 * @returns never
 * @throws InvalidOperationError with `CAPTION_NOT_SUPPORTED_MESSAGE`
 */
async function refuse(): Promise<never> {
  throw new InvalidOperationError(CAPTION_NOT_SUPPORTED_MESSAGE);
}
