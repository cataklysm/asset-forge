import { afterEach, expect, it, vi } from 'vitest';
import type { WorkspaceManager, WorkspaceSession } from '@assetforge/core';
import type { JobHost } from '../src/main/job-host.js';
import { DuplicateIndexer } from '../src/main/duplicate-indexer.js';

afterEach(() => vi.useRealTimers());
it('starts the next batch promptly after completion rather than waiting for the idle poll', async () => {
  vi.useFakeTimers();
  const enqueue = vi.fn(async () => ['job']);
  const session = {
    database: {
      duplicates: {
        stats: async () => ({ paused: false }),
        prepare: async () => 0,
        pending: async () => [{ sha256: 'a', relativePath: 'a.png' }],
      },
      jobs: { enqueue },
    },
    now: () => new Date(),
    newId: () => 'job',
  } as unknown as WorkspaceSession;
  const manager = {
    current: () => ({ name: 'test' }),
    read: <T>(work: (session: WorkspaceSession) => Promise<T>) => work(session),
  } as unknown as WorkspaceManager;
  const host = { changed: vi.fn(), wake: vi.fn() } as unknown as JobHost;
  const indexer = new DuplicateIndexer(manager, host, () => {});
  indexer.start();
  await vi.advanceTimersByTimeAsync(250);
  expect(enqueue).toHaveBeenCalledTimes(1);
  indexer.request();
  await vi.advanceTimersByTimeAsync(250);
  expect(enqueue).toHaveBeenCalledTimes(2);
  await indexer.stop();
  await vi.advanceTimersByTimeAsync(3000);
  expect(enqueue).toHaveBeenCalledTimes(2);
});
