import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate as nextTurn } from 'node:timers/promises';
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
    queueWorkerUrl: new URL('../.test-build/queue-worker.mjs', import.meta.url),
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
});
