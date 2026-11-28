import { join } from 'node:path';
import {
  CAPTION_DESCRIBE_AGAIN_MESSAGE,
  CAPTION_FILE_JOB,
  type CaptionPreview,
  type EnqueueCaptionResult,
  type FileCaption,
  type IpcChannel,
} from '@assetforge/contracts';
import {
  acceptCaptionProposal,
  CAPTION_PROMPT,
  createCaptionFileHandler,
  discardCaptionProposal,
  enqueueCaptions,
  getCaption,
  previewCaptions,
  saveCaption,
  saveDescribedCaption,
  type WorkspaceSession,
} from '@assetforge/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { workspaceHandlers, type JobHostDependencies } from '../src/main/job-host.js';
import { createHarness, type Harness } from './analysis-harness.js';

// The core caption functions are stubs until lane core lands; these tests replace them and check what the channels
// hand them. The handler factory keeps its real body and is only watched.
vi.mock('@assetforge/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@assetforge/core')>();
  return {
    ...actual,
    getCaption: vi.fn(),
    saveCaption: vi.fn(),
    saveDescribedCaption: vi.fn(),
    acceptCaptionProposal: vi.fn(),
    discardCaptionProposal: vi.fn(),
    previewCaptions: vi.fn(),
    enqueueCaptions: vi.fn(),
    createCaptionFileHandler: vi.fn(actual.createCaptionFileHandler),
  };
});

const fileId = '0a2b8c1e-5d4a-4b6e-8f10-1a2b3c4d5e6f';
const unknownId = '1b2b8c1e-5d4a-4b6e-8f10-1a2b3c4d5e6f';
const target = { kind: 'files' as const, fileIds: [fileId] };
const noCaption: FileCaption = { caption: null, proposal: null };
const counts: CaptionPreview = {
  toCaption: 1,
  toReplace: 0,
  toPropose: 0,
  alreadyCaptioned: 0,
  alreadyQueued: 0,
  notAnalysable: 0,
};
const queued: EnqueueCaptionResult = {
  enqueued: 1,
  skipped: { notFound: 0, notAnalysable: 0, alreadyQueued: 0, alreadyCaptioned: 0 },
};

/** One valid request per caption channel, naming ids nothing stores. */
const requests: Record<string, unknown> = {
  'captions:get': { fileId: unknownId },
  'captions:save': { fileId: unknownId, text: 'A fox.', baseUpdatedAt: null },
  'captions:saveDescribed': { fileId: unknownId },
  'captions:acceptProposal': { fileId: unknownId, createdAt: '2026-11-28T10:00:00.000Z' },
  'captions:discardProposal': { fileId: unknownId },
  'captions:preview': { target, providerId: unknownId, force: false },
  'captions:enqueue': { target, providerId: unknownId, model: 'm', promptId: unknownId, force: false },
};

let h: Harness;

beforeEach(async () => {
  vi.clearAllMocks();
  vi.mocked(getCaption).mockResolvedValue(noCaption);
  vi.mocked(saveCaption).mockResolvedValue(noCaption);
  vi.mocked(saveDescribedCaption).mockResolvedValue(noCaption);
  vi.mocked(acceptCaptionProposal).mockResolvedValue(noCaption);
  vi.mocked(discardCaptionProposal).mockResolvedValue(noCaption);
  vi.mocked(previewCaptions).mockResolvedValue(counts);
  vi.mocked(enqueueCaptions).mockResolvedValue(queued);
  h = await createHarness();
});
afterEach(async () => {
  await h.close();
});

/** Opens a new workspace in the harness. */
async function openWorkspace(): Promise<void> {
  await h.ok('workspace:create', { name: 'Captions', rootPath: join(h.base, 'workspace') });
}

/** The error code of a failed call; throws when the call succeeded. */
async function errorOf(channel: IpcChannel, request: unknown): Promise<{ code: string; message: string }> {
  const result = await h.call(channel, request);
  if (result.ok) throw new Error(`${channel} succeeded`);
  return result.error;
}

describe('the caption channels', () => {
  it('every channel needs an open workspace', async () => {
    for (const [channel, request] of Object.entries(requests)) {
      expect((await errorOf(channel as IpcChannel, request)).code, channel).toBe('no_workspace_open');
    }
    // Also before the provider is resolved: without an id and without any entry.
    expect((await errorOf('captions:preview', { target, force: false })).code).toBe('no_workspace_open');
    expect((await errorOf('captions:enqueue', { target, model: 'm', force: false })).code).toBe('no_workspace_open');
    for (const core of [getCaption, saveCaption, saveDescribedCaption, previewCaptions, enqueueCaptions]) {
      expect(core).not.toHaveBeenCalled();
    }
  });

  it('captions:enqueue resolves provider, model and prompt like analysis:enqueue', async () => {
    await openWorkspace();
    const start = { target, model: 'm', force: true };

    expect((await errorOf('captions:enqueue', start)).code).toBe('provider_not_configured');
    const gateway = await h.provider({ name: 'Gateway', url: 'http://127.0.0.1:1' });
    const venice = await h.venice({ url: 'http://127.0.0.1:1' });
    expect((await errorOf('captions:enqueue', { ...start, providerId: unknownId })).code).toBe('not_found');
    expect((await errorOf('captions:enqueue', { ...start, providerId: venice.id })).code).toBe('invalid_operation');
    expect((await errorOf('captions:enqueue', { ...start, promptId: unknownId })).code).toBe('not_found');
    const prompts = await h.ok('analysisPrompts:list', {});
    const tagging = prompts.prompts.find((prompt) => prompt.purpose === 'tagging')!;
    expect((await errorOf('captions:enqueue', { ...start, promptId: tagging.id })).code).toBe('not_found');
    expect(enqueueCaptions).not.toHaveBeenCalled();

    // Without a prompt id the first caption prompt runs, then the one used last.
    const changed = vi.spyOn(h.services.jobHost, 'changed');
    const wake = vi.spyOn(h.services.jobHost, 'wake');
    expect(await h.ok('captions:enqueue', start)).toEqual(queued);
    expect(vi.mocked(enqueueCaptions).mock.calls[0]![1]).toEqual({
      target,
      force: true,
      model: 'm',
      provider: { id: gateway.id, name: 'Gateway' },
      prompt: { name: 'Default', text: CAPTION_PROMPT },
    });
    expect(changed).toHaveBeenCalledTimes(1);
    expect(wake).toHaveBeenCalledTimes(1);

    const short = await h.ok('analysisPrompts:save', { purpose: 'caption', name: 'Short', text: 'One line.' });
    await h.ok('captions:enqueue', { ...start, promptId: short.id, providerId: gateway.id });
    await h.ok('captions:enqueue', start);
    expect(vi.mocked(enqueueCaptions).mock.calls[2]![1]).toMatchObject({
      prompt: { name: 'Short', text: 'One line.' },
    });
    expect((await h.ok('analysisPrompts:list', {})).lastUsed.caption).toBe(short.id);
    expect((await h.ok('providers:list', {})).lastUsedId).toBe(gateway.id);

    // Nothing queued: the scheduler is not told.
    changed.mockClear();
    wake.mockClear();
    vi.mocked(enqueueCaptions).mockResolvedValueOnce({ ...queued, enqueued: 0 });
    await h.ok('captions:enqueue', start);
    expect(changed).not.toHaveBeenCalled();
    expect(wake).not.toHaveBeenCalled();
  });

  it('captions:preview resolves the provider and ignores it for the counts', async () => {
    await openWorkspace();
    expect((await errorOf('captions:preview', { target, force: false })).code).toBe('provider_not_configured');
    const first = await h.provider({ name: 'First', url: 'http://127.0.0.1:1' });
    const second = await h.provider({ name: 'Second', url: 'http://127.0.0.1:2' });
    const venice = await h.venice({ url: 'http://127.0.0.1:1' });
    expect((await errorOf('captions:preview', { target, providerId: unknownId, force: false })).code).toBe('not_found');
    expect((await errorOf('captions:preview', { target, providerId: venice.id, force: false })).code).toBe(
      'invalid_operation',
    );
    expect(previewCaptions).not.toHaveBeenCalled();

    expect(await h.ok('captions:preview', { target, providerId: first.id, force: false })).toEqual(counts);
    await h.ok('captions:preview', { target, providerId: second.id, force: false });
    const [one, two] = vi.mocked(previewCaptions).mock.calls.map((call) => call[1]);
    expect(one).toEqual({ target, force: false });
    expect(two).toEqual(one);
  });

  it('captions:saveDescribed without a kept text answers CAPTION_DESCRIBE_AGAIN_MESSAGE', async () => {
    await openWorkspace();
    expect(await errorOf('captions:saveDescribed', { fileId })).toEqual({
      code: 'invalid_operation',
      message: CAPTION_DESCRIBE_AGAIN_MESSAGE,
    });
    expect(saveDescribedCaption).not.toHaveBeenCalled();
  });

  it('reads go through manager.read, writes through manager.exclusive', async () => {
    await openWorkspace();
    const gateway = await h.provider({ name: 'Gateway', url: 'http://127.0.0.1:1' });
    vi.spyOn(h.services.describe, 'kept').mockReturnValue({
      fileId,
      text: 'A fox.',
      providerName: 'Gateway',
      model: 'm',
      promptName: 'Default',
    });
    const read = vi.spyOn(h.manager, 'read');
    const exclusive = vi.spyOn(h.manager, 'exclusive');
    const cases: [IpcChannel, unknown, 'read' | 'exclusive'][] = [
      ['captions:get', { fileId }, 'read'],
      ['captions:preview', { target, providerId: gateway.id, force: false }, 'read'],
      ['captions:enqueue', { target, providerId: gateway.id, model: 'm', force: false }, 'read'],
      ['captions:save', { fileId, text: 'A fox.', baseUpdatedAt: null }, 'exclusive'],
      ['captions:saveDescribed', { fileId }, 'exclusive'],
      ['captions:acceptProposal', { fileId, createdAt: '2026-11-28T10:00:00.000Z' }, 'exclusive'],
      ['captions:discardProposal', { fileId }, 'exclusive'],
    ];
    for (const [channel, request, step] of cases) {
      read.mockClear();
      exclusive.mockClear();
      expect((await h.call(channel, request)).ok, channel).toBe(true);
      expect(read.mock.calls.length, channel).toBe(step === 'read' ? 1 : 0);
      expect(exclusive.mock.calls.length, channel).toBe(step === 'exclusive' ? 1 : 0);
    }
    expect(vi.mocked(saveCaption).mock.calls[0]![1]).toEqual({ fileId, text: 'A fox.', baseUpdatedAt: null });
    expect(vi.mocked(acceptCaptionProposal).mock.calls[0]![1]).toEqual({
      fileId,
      createdAt: '2026-11-28T10:00:00.000Z',
    });
    expect(vi.mocked(discardCaptionProposal).mock.calls[0]![1]).toBe(fileId);
  });

  it('every owner write names the file in changes:since, a refused one does not', async () => {
    await openWorkspace();
    vi.spyOn(h.services.describe, 'kept').mockReturnValue({
      fileId,
      text: 'A fox.',
      providerName: 'Gateway',
      model: 'm',
      promptName: 'Default',
    });
    const writes: [IpcChannel, unknown][] = [
      ['captions:save', { fileId, text: 'A fox.', baseUpdatedAt: null }],
      ['captions:saveDescribed', { fileId }],
      ['captions:acceptProposal', { fileId, createdAt: '2026-11-28T10:00:00.000Z' }],
      ['captions:discardProposal', { fileId }],
    ];
    for (const [channel, request] of writes) {
      const { cursor } = await h.ok('changes:since', { cursor: null });
      expect((await h.call(channel, request)).ok, channel).toBe(true);
      const changes = await h.ok('changes:since', { cursor });
      expect(changes.reset, channel).toBe(false);
      expect(changes.fileIds, channel).toEqual([fileId]);
    }

    const { cursor } = await h.ok('changes:since', { cursor: null });
    vi.mocked(saveCaption).mockRejectedValueOnce(new Error('refused'));
    expect((await h.call('captions:save', { fileId, text: 'A fox.', baseUpdatedAt: null })).ok).toBe(false);
    expect((await h.ok('changes:since', { cursor })).fileIds).toEqual([]);
  });

  it('a throwing report never fails the write', async () => {
    await openWorkspace();
    vi.spyOn(h.services.jobHost, 'fileChanged').mockImplementation(() => {
      throw new Error('feed broken');
    });
    expect(await h.ok('captions:discardProposal', { fileId })).toEqual(noCaption);
  });
});

describe('the job host', () => {
  it('the workspace handlers include vision.caption_file with local_gpu', async () => {
    await openWorkspace();
    const dependencies = {
      feed: { fileChanged: vi.fn(), fileAdded: vi.fn() },
      vision: vi.fn(() => null),
      images: { jpeg: vi.fn() },
      provider: vi.fn(() => null),
      imageProviders: {},
      generationImages: {},
      remote: {},
    } as unknown as JobHostDependencies;
    let session!: WorkspaceSession;
    const handlers = await h.manager.read(async (open) => {
      session = open;
      return workspaceHandlers(dependencies, open);
    });
    expect(handlers[CAPTION_FILE_JOB]?.resourceClass).toBe('local_gpu');
    expect(createCaptionFileHandler).toHaveBeenCalledWith({
      session,
      vision: dependencies.vision,
      images: dependencies.images,
      effects: dependencies.feed,
    });
  });
});
