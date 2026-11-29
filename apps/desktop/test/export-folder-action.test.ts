import { join } from 'node:path';
import { EXPORT_FOLDER_GONE_MESSAGE, ipcContract } from '@assetforge/contracts';
import { exportFolderOf, type WorkspaceManager, type WorkspaceSession } from '@assetforge/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createShowExportFolder } from '../src/main/export-folder-action.js';

// `exportFolderOf` is a stub until the core lane lands.
vi.mock('@assetforge/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@assetforge/core')>();
  return { ...actual, exportFolderOf: vi.fn() };
});

const jobId = '0a2b8c1e-5d4a-4b6e-8f10-1a2b3c4d5e6f';
const session = {} as unknown as WorkspaceSession;
const manager = {
  read: async (work: (s: WorkspaceSession) => Promise<unknown>) => work(session),
} as unknown as WorkspaceManager;
const folder = join('D:', 'exports', 'My_set 2026-11-29 0905');

let openFolder: ReturnType<typeof vi.fn<(path: string) => Promise<void>>>;
let isDirectory: ReturnType<typeof vi.fn<(path: string) => Promise<boolean>>>;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(exportFolderOf).mockResolvedValue({
    directory: join('D:', 'exports'),
    folderName: 'My_set 2026-11-29 0905',
  });
  openFolder = vi.fn(async () => {});
  isDirectory = vi.fn(async () => true);
});

/** The handler over the fakes. */
function handler() {
  return createShowExportFolder({ manager, host: { openFolder }, isDirectory });
}

/** The error a call answers; fails when it succeeds. */
async function errorOf(): Promise<{ code?: string; message: string }> {
  try {
    await handler()({ jobId });
  } catch (error) {
    return error as { code?: string; message: string };
  }
  throw new Error('the call succeeded');
}

describe('jobs:showExportFolder', () => {
  it('opens the folder of the job when it exists', async () => {
    expect(await handler()({ jobId })).toEqual({});
    expect(exportFolderOf).toHaveBeenCalledWith(session, jobId);
    expect(isDirectory).toHaveBeenCalledWith(folder);
    expect(openFolder).toHaveBeenCalledWith(folder);
  });

  it('answers invalid_operation without opening anything when the folder is gone', async () => {
    isDirectory.mockResolvedValue(false);
    const error = await errorOf();
    expect(error).toMatchObject({ message: EXPORT_FOLDER_GONE_MESSAGE });
    expect(error.constructor.name).toBe('InvalidOperationError');
    expect(openFolder).not.toHaveBeenCalled();
  });

  it('counts a failed check as a missing folder', async () => {
    isDirectory.mockRejectedValue(new Error('D:\\secret'));
    expect(await errorOf()).toMatchObject({ message: EXPORT_FOLDER_GONE_MESSAGE });
    expect(openFolder).not.toHaveBeenCalled();
  });

  it('answers the same fixed message when the shell fails, without its text', async () => {
    openFolder.mockRejectedValue(new Error('D:\\secret failed'));
    const error = await errorOf();
    expect(error.message).toBe(EXPORT_FOLDER_GONE_MESSAGE);
    expect(error.constructor.name).toBe('InvalidOperationError');
  });

  it('lets an unknown or foreign job through as the core answers it', async () => {
    vi.mocked(exportFolderOf).mockRejectedValue(new Error('not_found'));
    expect(await errorOf()).toMatchObject({ message: 'not_found' });
    expect(isDirectory).not.toHaveBeenCalled();
  });

  it('takes only the job id in the request', () => {
    const request = ipcContract['jobs:showExportFolder'].request;
    expect(request.safeParse({ jobId }).success).toBe(true);
    expect(Object.keys(request.shape)).toEqual(['jobId']);
  });
});
