import { CAPTION_DESCRIBE_AGAIN_MESSAGE, JOB_ERROR_MESSAGES, type CaptionChannel } from '@assetforge/contracts';
import {
  acceptCaptionProposal,
  discardCaptionProposal,
  enqueueCaptions,
  getCaption,
  InvalidOperationError,
  previewCaptions,
  ProviderNotConfiguredError,
  saveCaption,
  saveDescribedCaption,
  type WorkspaceManager,
  type WorkspaceSession,
} from '@assetforge/core';
import type { AnalysisPromptStore } from './analysis-prompts.js';
import type { DescribeController } from './describe-controller.js';
import type { IpcHandlers, IpcRequest, IpcResponse } from './ipc.js';
import { markJobsChanged } from './job-handlers.js';
import type { JobHost } from './job-host.js';
import type { ProviderEntry } from './provider-entry.js';
import type { ProviderStore } from './provider-store.js';

// Kept free of Electron imports. Every channel needs an open workspace: the read runs through `manager.read`, the
// owner's writes through `manager.exclusive`, and the enqueue through `read` like `analysis:enqueue` (each repository
// call is one transaction). Prompt and provider entry are resolved inside the workspace step, so without a workspace a
// call answers no_workspace_open whatever the ids. No caption text is ever logged here.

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
  const { manager, describe } = dependencies;
  return {
    'captions:get': (request) => manager.read((session) => getCaption(session, request.fileId)),
    'captions:save': (request) => ownerWrite(dependencies, request.fileId, (session) => saveCaption(session, request)),
    'captions:saveDescribed': (request) =>
      ownerWrite(dependencies, request.fileId, (session) => saveDescribedIn(describe, session, request.fileId)),
    'captions:acceptProposal': (request) =>
      ownerWrite(dependencies, request.fileId, (session) => acceptCaptionProposal(session, request)),
    'captions:discardProposal': (request) =>
      ownerWrite(dependencies, request.fileId, (session) => discardCaptionProposal(session, request.fileId)),
    'captions:preview': (request) => manager.read((session) => previewIn(dependencies.providers, session, request)),
    'captions:enqueue': (request) => enqueue(dependencies, request),
  };
}

/**
 * Runs one write of the owner in the workspace queue and, once it succeeded, names the file in the change feed, so
 * open lists and the detail dialog update it in place as after a caption job. A refused write names nothing.
 *
 * @param dependencies the workspace manager and the job host whose feed takes the file
 * @param fileId the file the write changes
 * @param write the write inside the queue
 * @returns what the write answered
 */
async function ownerWrite<T>(
  dependencies: CaptionHandlerDependencies,
  fileId: string,
  write: (session: WorkspaceSession) => Promise<T>,
): Promise<T> {
  const result = await dependencies.manager.exclusive(write);
  try {
    dependencies.jobs.fileChanged(fileId);
  } catch {
    // The feed only drives in-place updates; the write itself succeeded.
  }
  return result;
}

/**
 * Stores the answer kept from the last Image to prompt request of the file, with the origin `ai`. The renderer
 * sends only the file id, so the stored text and its record are always the provider's.
 *
 * @param describe the describe controller holding the kept answer
 * @param session the open workspace
 * @param fileId the file
 * @returns the file's caption and proposal
 * @throws InvalidOperationError with `CAPTION_DESCRIBE_AGAIN_MESSAGE` when nothing is kept for the file
 */
async function saveDescribedIn(
  describe: DescribeController,
  session: WorkspaceSession,
  fileId: string,
): Promise<IpcResponse<'captions:saveDescribed'>> {
  const kept = describe.kept(fileId);
  if (kept === null) throw new InvalidOperationError(CAPTION_DESCRIBE_AGAIN_MESSAGE);
  const { text, providerName, model, promptName } = kept;
  return saveDescribedCaption(session, { fileId, text, record: { providerName, model, promptName } });
}

/**
 * The vision entry a preview or an enqueue runs on: the given one (else not_found, or invalid_operation for an image
 * entry), the one used last, the first; the rule of `analysis:enqueue`.
 *
 * @param providers the provider entries
 * @param providerId the entry the request named, if any
 * @returns the entry
 * @throws ProviderNotConfiguredError when there is no vision entry at all
 */
function visionEntryFor(providers: ProviderStore, providerId: string | undefined): ProviderEntry {
  const entry = providers.resolve(providerId);
  if (entry === null) throw new ProviderNotConfiguredError(JOB_ERROR_MESSAGES.provider_not_configured);
  return entry;
}

/**
 * Counts what a caption start would queue and skip. The entry is resolved for its errors only; the counts depend on
 * the target and `force` alone.
 *
 * @param providers the provider entries
 * @param session the open workspace
 * @param request the preview request
 * @returns the counts
 */
function previewIn(
  providers: ProviderStore,
  session: WorkspaceSession,
  request: IpcRequest<'captions:preview'>,
): Promise<IpcResponse<'captions:preview'>> {
  visionEntryFor(providers, request.providerId);
  return previewCaptions(session, { target: request.target, force: request.force });
}

/**
 * Queues the caption jobs and wakes the scheduler when one was queued.
 *
 * @param dependencies what the channel works with
 * @param request the enqueue request
 * @returns the counts
 */
async function enqueue(
  dependencies: CaptionHandlerDependencies,
  request: IpcRequest<'captions:enqueue'>,
): Promise<IpcResponse<'captions:enqueue'>> {
  const result = await dependencies.manager.read((session) => enqueueIn(dependencies, session, request));
  if (result.enqueued > 0) markJobsChanged(dependencies.jobs);
  return result;
}

/**
 * Queues the caption jobs inside the workspace read, on the resolved prompt and entry.
 *
 * @param dependencies the prompts and provider entries
 * @param session the open workspace
 * @param request the enqueue request
 * @returns the counts
 */
async function enqueueIn(
  dependencies: CaptionHandlerDependencies,
  session: WorkspaceSession,
  request: IpcRequest<'captions:enqueue'>,
): Promise<IpcResponse<'captions:enqueue'>> {
  const { prompts, providers } = dependencies;
  const { target, model, force } = request;
  const prompt = prompts.resolve('caption', request.promptId);
  const entry = visionEntryFor(providers, request.providerId);
  const counts = await enqueueCaptions(session, {
    target,
    force,
    model,
    provider: { id: entry.id, name: entry.name },
    prompt: { name: prompt.name, text: prompt.text },
  });
  // Also when nothing was queued: the owner chose this prompt and this provider. Neither throws.
  prompts.markUsed(prompt);
  providers.markUsed(entry.id);
  return counts;
}
