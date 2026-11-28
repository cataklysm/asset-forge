import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { once } from 'node:events';
import { Worker } from 'node:worker_threads';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { NewJob, WorkspaceDatabase } from '@assetforge/core';
import { MIGRATIONS_FOLDER, openWorkspaceDatabase } from '../src/index.js';

const NOW = '2026-11-29T12:00:00.000Z';
const uuid = (value: number) => `00000000-0000-4000-8000-${String(value).padStart(12, '0')}`;
let directory: string;
let database: WorkspaceDatabase;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'af-queue-worker-'));
  database = await openWorkspaceDatabase(join(directory, 'workspace.sqlite'), MIGRATIONS_FOLDER, {
    queueWorkerUrl:
      process.env.ASSETFORGE_QUEUE_WORKER_TEST_URL === undefined
        ? new URL('../.test-build/queue-worker.mjs', import.meta.url)
        : new URL(process.env.ASSETFORGE_QUEUE_WORKER_TEST_URL),
  });
});

afterEach(async () => {
  await database?.close();
  await rm(directory, { recursive: true, force: true });
});

function jobs(count: number): NewJob[] {
  return Array.from({ length: count }, (_, index) => ({
    id: uuid(index + 10),
    type: 'file.download',
    resourceClass: 'io',
    fileId: null,
    lane: 'example.com',
    dedupeKey: `url:https://example.com/${index}.jpg`,
    payload: { v: 1, url: `https://example.com/${index}.jpg`, target: null, skipDuplicates: true },
  }));
}

async function crawl() {
  const id = uuid(2);
  await database.siteCrawls.insert({
    id,
    profile: {
      id: uuid(1),
      name: 'Gallery',
      site: 'example.com',
      thumbnails: '//a/@href',
      pagination: '',
      file: '',
      kinds: ['image'],
      minBytes: 0,
      urlContains: '',
      maxPages: 20,
      maxFiles: 5000,
    },
    galleryUrl: 'https://example.com/gallery',
    target: null,
    targetAssetName: null,
    progress: { pages: 1, files: 5000, cancelling: false },
    result: null,
    checkpoint: null,
    importedAt: null,
    completedAt: NOW,
    createdAt: NOW,
    updatedAt: NOW,
  });
  return id;
}

describe('background queue insertion', () => {
  it('keeps the calling event loop and reads available before a large atomic insert finishes', async () => {
    let finished = false;
    const pending = database.jobs.enqueue({ jobs: jobs(5000), now: NOW }).then((ids) => {
      finished = true;
      return ids;
    });
    await nextTurn();
    expect(finished, 'the synchronous insert blocked the event loop until all jobs were committed').toBe(false);
    expect((await database.jobs.counts()).queued).toBe(0);
    expect(await pending).toHaveLength(5000);
    expect((await database.jobs.counts()).queued).toBe(5000);
  }, 15_000);

  it('includes worker commits in backup change detection without making reads count as writes', async () => {
    const before = database.changeCount();
    await database.jobs.enqueue({ jobs: jobs(500), now: NOW });
    const after = database.changeCount();
    expect(after).toBeGreaterThan(before);
    await database.jobs.counts();
    expect(database.changeCount()).toBe(after);
  });

  it('closes only after pending writes finish', async () => {
    const pending = database.jobs.enqueue({ jobs: jobs(500), now: NOW });
    const closing = database.close();
    expect(await pending).toHaveLength(500);
    await closing;
    database = await openWorkspaceDatabase(join(directory, 'workspace.sqlite'), MIGRATIONS_FOLDER);
    expect((await database.jobs.counts()).queued).toBe(500);
  });

  it('waits asynchronously for a competing writer and serializes scheduler/file writes behind the worker', async () => {
    const locker = new Worker(new URL('./queue-lock-worker.mjs', import.meta.url), {
      workerData: { path: join(directory, 'workspace.sqlite') },
    });
    const exited = once(locker, 'exit');
    await once(locker, 'message');
    const started = performance.now();
    let releaseDelay = 0;
    const release = setTimeout(() => {
      releaseDelay = performance.now() - started;
      locker.postMessage('release');
    }, 75);
    try {
      const pending = database.jobs.enqueue({ jobs: jobs(500), now: NOW });
      const otherWrite = database.meta.init({ id: uuid(1), formatVersion: 1, name: 'Test', createdAt: NOW });
      expect((await database.jobs.counts()).queued).toBe(0);
      await Promise.all([pending, otherWrite]);
      expect(releaseDelay).toBeGreaterThan(0);
      expect(releaseDelay).toBeLessThan(1500);
      expect((await database.jobs.counts()).queued).toBe(500);
      expect((await database.meta.get())?.name).toBe('Test');
    } finally {
      clearTimeout(release);
      locker.postMessage('release');
      await exited;
    }
  }, 15_000);

  it('preserves atomic extraction lineage, shared queued jobs, known URLs and deduplication', async () => {
    const id = await crawl();
    const batch = jobs(101);
    await database.jobs.enqueue({ jobs: batch.slice(0, 1), now: NOW });
    const known = ['https://example.com/known.jpg'];
    expect(await database.siteCrawls.enqueueDownloads(id, batch, known, NOW)).toHaveLength(100);
    expect(await database.siteCrawls.downloadProgress(id)).toMatchObject({
      total: 102,
      queued: 101,
      alreadyPresent: 1,
    });
    expect((await database.siteCrawls.get(id))?.importedAt).toBe(NOW);
    expect(await database.siteCrawls.enqueueDownloads(id, batch, known, NOW)).toEqual([]);
    expect((await database.jobs.counts()).queued).toBe(101);
  });

  it('rolls back every inserted job when extraction validation fails and leaves later writes usable', async () => {
    const id = await crawl();
    const batch = jobs(100);
    batch[1]!.payload = { v: 99 };
    await expect(database.siteCrawls.enqueueDownloads(id, batch, [], NOW)).rejects.toMatchObject({
      code: 'validation_failed',
    });
    expect((await database.jobs.counts()).queued).toBe(0);
    expect(await database.siteCrawls.downloadProgress(id)).toBeNull();
    expect((await database.siteCrawls.get(id))?.importedAt).toBeNull();
    expect(await database.jobs.enqueue({ jobs: jobs(1), now: NOW })).toHaveLength(1);
  });

  it('reports a worker startup failure without falling back to a blocking insert or completing the import', async () => {
    await database.close();
    database = await openWorkspaceDatabase(join(directory, 'workspace.sqlite'), MIGRATIONS_FOLDER, {
      queueWorkerUrl: new URL('./missing-queue-worker.mjs', import.meta.url),
    });
    await expect(database.jobs.enqueue({ jobs: jobs(100), now: NOW })).rejects.toThrow(
      'Could not add jobs to the queue',
    );
    expect((await database.jobs.counts()).queued).toBe(0);
    expect(await database.jobs.enqueue({ jobs: jobs(1), now: NOW })).toHaveLength(1);
  });
});
