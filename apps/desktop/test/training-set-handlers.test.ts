import type { TrainingSetChannel } from '@assetforge/contracts';
import {
  addTrainingSetFiles,
  createTrainingSet,
  deleteTrainingSet,
  getTrainingSet,
  listTrainingSets,
  previewTrainingSetExport,
  removeTrainingSetFiles,
  startTrainingSetExport,
  trainingSetsOfFile,
  updateTrainingSet,
  type ExportFolders,
  type ExportProgressTracker,
  type WorkspaceManager,
  type WorkspaceSession,
} from '@assetforge/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createTrainingSetHandlers } from '../src/main/training-set-handlers.js';

// The core use cases are stubs until the core lane lands; these tests replace them and check how the channels reach
// them: which workspace queue runs them and what happens to the job host afterwards.
vi.mock('@assetforge/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@assetforge/core')>();
  return {
    ...actual,
    listTrainingSets: vi.fn(),
    getTrainingSet: vi.fn(),
    createTrainingSet: vi.fn(),
    updateTrainingSet: vi.fn(),
    deleteTrainingSet: vi.fn(),
    addTrainingSetFiles: vi.fn(),
    removeTrainingSetFiles: vi.fn(),
    trainingSetsOfFile: vi.fn(),
    previewTrainingSetExport: vi.fn(),
    startTrainingSetExport: vi.fn(),
  };
});

const setId = '0a2b8c1e-5d4a-4b6e-8f10-1a2b3c4d5e6f';
const fileId = '1b2b8c1e-5d4a-4b6e-8f10-1a2b3c4d5e6f';
const session = { marker: 'session' } as unknown as WorkspaceSession;
const folders = { marker: 'folders' } as unknown as ExportFolders;
const running = { jobId: setId, setId, done: 1, total: 4, cancelling: false };

/** The calls the fake manager saw, in order. */
let queues: string[];
let progress: ExportProgressTracker;
let wake: ReturnType<typeof vi.fn<() => void>>;
let changed: ReturnType<typeof vi.fn<() => void>>;
let manager: WorkspaceManager;

beforeEach(() => {
  vi.clearAllMocks();
  queues = [];
  manager = {
    read: vi.fn(async (work: (s: WorkspaceSession) => Promise<unknown>) => {
      queues.push('read');
      return work(session);
    }),
    exclusive: vi.fn(async (work: (s: WorkspaceSession) => Promise<unknown>) => {
      queues.push('exclusive');
      return work(session);
    }),
  } as unknown as WorkspaceManager;
  progress = { current: vi.fn(() => running) } as unknown as ExportProgressTracker;
  wake = vi.fn<() => void>();
  changed = vi.fn<() => void>();
  vi.mocked(startTrainingSetExport).mockResolvedValue({ jobId: fileId });
  vi.mocked(deleteTrainingSet).mockResolvedValue(undefined);
});

/** The handlers over the fakes. */
function handlers() {
  return createTrainingSetHandlers({ manager, jobs: { wake, changed }, folders, progress });
}

describe('the training set channels', () => {
  it.each([
    ['trainingSets:list', { query: '', offset: 0, limit: 10 }, listTrainingSets],
    ['trainingSets:get', { setId }, getTrainingSet],
    ['trainingSets:forFile', { fileId }, trainingSetsOfFile],
    ['trainingSets:previewExport', { setId }, previewTrainingSetExport],
  ] as const)('%s runs in the read queue', async (channel, request, core) => {
    vi.mocked(core as (...args: unknown[]) => unknown).mockResolvedValue('answer');
    const handler = handlers()[channel as TrainingSetChannel] as (request: unknown) => Promise<unknown>;
    expect(await handler(request)).toBe('answer');
    expect(queues).toEqual(['read']);
    expect(core).toHaveBeenCalledWith(session, expect.anything());
  });

  it.each([
    ['trainingSets:create', { name: 'Set', description: '' }, createTrainingSet],
    ['trainingSets:update', { setId, name: 'Set' }, updateTrainingSet],
    ['trainingSets:addFiles', { setId, fileIds: [fileId] }, addTrainingSetFiles],
    ['trainingSets:removeFiles', { setId, fileIds: [fileId] }, removeTrainingSetFiles],
  ] as const)('%s runs in the exclusive queue and hands the request on', async (channel, request, core) => {
    vi.mocked(core as (...args: unknown[]) => unknown).mockResolvedValue('answer');
    const handler = handlers()[channel as TrainingSetChannel] as (request: unknown) => Promise<unknown>;
    expect(await handler(request)).toBe('answer');
    expect(queues).toEqual(['exclusive']);
    expect(core).toHaveBeenCalledWith(session, request);
  });

  it('deletes in the exclusive queue and answers an empty object', async () => {
    expect(await handlers()['trainingSets:delete']({ setId })).toEqual({});
    expect(queues).toEqual(['exclusive']);
    expect(deleteTrainingSet).toHaveBeenCalledWith(session, setId);
  });

  it('starts an export in the exclusive queue, so two starts cannot race, and wakes the job host once', async () => {
    const request = { setId, directory: 'D:\\export', missingCaption: 'skip' as const };
    expect(await handlers()['trainingSets:export'](request)).toEqual({ jobId: fileId });
    expect(queues).toEqual(['exclusive']);
    expect(startTrainingSetExport).toHaveBeenCalledWith(session, folders, request);
    expect(wake).toHaveBeenCalledTimes(1);
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('does not wake the job host when the start is refused', async () => {
    vi.mocked(startTrainingSetExport).mockRejectedValue(new Error('refused'));
    await expect(
      handlers()['trainingSets:export']({ setId, directory: 'D:\\export', missingCaption: 'skip' }),
    ).rejects.toThrow('refused');
    expect(wake).not.toHaveBeenCalled();
    expect(changed).not.toHaveBeenCalled();
  });

  it('answers the progress without the queue', async () => {
    expect(await handlers()['trainingSets:exportProgress']({})).toBe(running);
    expect(queues).toEqual([]);
    expect(manager.read).not.toHaveBeenCalled();
    expect(manager.exclusive).not.toHaveBeenCalled();
  });

  it('answers a null progress without a workspace and never calls the manager', async () => {
    vi.mocked(progress.current).mockReturnValue(null);
    const noWorkspace = {
      read: vi.fn(() => Promise.reject(new Error('no_workspace_open'))),
      exclusive: vi.fn(() => Promise.reject(new Error('no_workspace_open'))),
    } as unknown as WorkspaceManager;
    const bare = createTrainingSetHandlers({ manager: noWorkspace, jobs: { wake, changed }, folders, progress });
    expect(await bare['trainingSets:exportProgress']({})).toBeNull();
    expect(noWorkspace.read).not.toHaveBeenCalled();
    expect(noWorkspace.exclusive).not.toHaveBeenCalled();
  });
});
