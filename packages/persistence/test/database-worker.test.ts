import { afterEach, beforeEach, expect, it } from 'vitest';
import { InvalidOperationError, NotFoundError } from '@assetforge/core';
import { openWorkspaceDatabase, MIGRATIONS_FOLDER } from '../src/index.js';
import { DatabaseWorkerClient } from '../src/database-worker-client.js';
import { addAsset, addFile, closeFixture, openFixture, TS, uuid, type Fixture } from './asset-trash-fixtures.js';
import { join } from 'node:path';
import { once } from 'node:events';
import { Worker } from 'node:worker_threads';

const workerUrl = process.env.AF_DATABASE_WORKER_TEST_URL
  ? new URL(process.env.AF_DATABASE_WORKER_TEST_URL)
  : new URL('../.test-build/database-worker.mjs', import.meta.url);
let fixture: Fixture;
beforeEach(async () => {
  fixture = await openFixture();
});
afterEach(async () => closeFixture(fixture));

/** @param mode connection mode @returns client over the disposable database */
function client(mode: 'reader' | 'writer') {
  return new DatabaseWorkerClient(workerUrl, { databaseFilePath: join(fixture.dir, 'ws.db'), mode });
}

it('reuses a persistent worker and preserves application errors without leaking native details', async () => {
  const writer = client('writer');
  try {
    const id = await addFile(fixture, 'image.png');
    expect(await writer.call('files.purge', id, TS)).toBe(false);
    await expect(
      writer.call('files.setPlacement', uuid(999), { assetId: null, role: null, relativePath: 'inbox/other.png' }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(await writer.call('files.list', { scope: { kind: 'all' }, offset: 0, limit: 10 })).toMatchObject({
      total: 1,
    });
    await fixture.db.fileMoves.begin({
      fileId: id,
      kind: 'trash',
      targetRelativePath: `.assetforge/trash/${id}_image.png`,
      targetAssetId: null,
      targetRole: null,
      createdAt: TS,
    });
    await writer.call('fileMoves.commit', id);
    await expect(
      writer.call('files.setPlacement', id, { assetId: null, role: null, relativePath: 'inbox/other.png' }),
    ).rejects.toBeInstanceOf(InvalidOperationError);
    expect(await writer.call('files.purge', id, TS)).toBe(true);
  } finally {
    await writer.close();
  }
  await expect(writer.call('files.purge', uuid(999), TS)).rejects.toThrow('closing');
});

it('rejects mutations on the query-only connection without changing data', async () => {
  const reader = client('reader');
  try {
    const id = await addFile(fixture, 'image.png');
    await expect(reader.call('files.markFailed', id, 'failed')).rejects.toMatchObject({
      code: 'internal_error',
      message: 'The database operation failed',
    });
    expect(await fixture.db.files.get(id)).toMatchObject({ status: 'complete' });
    expect(await reader.call('files.list', { scope: { kind: 'all' }, offset: 0, limit: 10 })).toMatchObject({
      total: 1,
    });
  } finally {
    await reader.close();
  }
});

it('drains accepted operations on close and never writes into a reopened workspace', async () => {
  const writer = client('writer');
  const id = await addFile(fixture, 'image.png');
  const pending = writer.call('files.markFailed', id, 'failed');
  const closing = writer.close();
  await expect(writer.call('files.markFailed', id, 'late')).rejects.toThrow('closing');
  await pending;
  await closing;
  expect(await fixture.db.files.get(id)).toMatchObject({ status: 'failed', error: 'failed' });
});

it('routes expensive work through workers while backup markers and main writes stay coordinated', async () => {
  const db = await openWorkspaceDatabase(join(fixture.dir, 'ws.db'), MIGRATIONS_FOLDER, {
    databaseWorkerUrl: workerUrl,
  });
  try {
    const assetId = uuid(800);
    await addAsset(fixture, assetId, 'Pump');
    const id = await addFile(fixture, 'image.png', { assetId, role: 'reference' });
    const before = db.changeCount();
    await db.tags.addToFiles({
      fileIds: [id],
      name: 'steel',
      displayName: 'Steel',
      origin: 'manual',
      newId: uuid(900),
      now: TS,
    });
    expect(db.changeCount()).toBeGreaterThan(before);
    const [renamed, file] = await Promise.all([
      db.tags.rename({ from: 'steel', name: 'metal', displayName: 'Metal', merge: false }),
      db.files.get(id),
    ]);
    expect(renamed).toEqual({ merged: false });
    expect(file).not.toBeNull();
    expect(await db.assets.list({ query: 'metal', offset: 0, limit: 10 })).toMatchObject({ total: 1 });
    await db.ensureDerivedData();
    expect(fixture.handle.pragma('foreign_key_check')).toEqual([]);
  } finally {
    await db.close();
  }
});

it('poisons a failed writer, releases its transaction before rejection, and never retries a lost write', async () => {
  const id = await addFile(fixture, 'image.png');
  const writer = new DatabaseWorkerClient(new URL('./database-crash-worker.mjs', import.meta.url), {
    databaseFilePath: join(fixture.dir, 'ws.db'),
    mode: 'writer',
  });
  await expect(writer.call('files.markFailed', id, 'lost')).rejects.toThrow('reopen');
  await expect(writer.call('files.markFailed', id, 'retried')).rejects.toThrow('reopen');
  await writer.close();
  expect(await fixture.db.files.get(id)).toMatchObject({ status: 'complete' });
  await fixture.db.files.markFailed(id, 'main write after worker exit');
  expect(await fixture.db.files.get(id)).toMatchObject({ error: 'main write after worker exit' });
});

it('rejects malformed worker responses instead of throwing in the main message listener', async () => {
  const writer = new DatabaseWorkerClient(new URL('./database-invalid-worker.mjs', import.meta.url), {
    databaseFilePath: join(fixture.dir, 'ws.db'),
    mode: 'writer',
  });
  await expect(writer.call('jobs.enqueue', { jobs: [], now: TS })).rejects.toThrow('reopen');
  await writer.close();
});

it('keeps WAL reads and the event loop available while a worker waits for a writer, and queues local writes safely', async () => {
  const db = await openWorkspaceDatabase(join(fixture.dir, 'ws.db'), MIGRATIONS_FOLDER, {
    databaseWorkerUrl: workerUrl,
  });
  await db.tags.suggest({ prefix: '', limit: 1 }); // Warm the query-only reader before holding a competing writer.
  const locker = new Worker(new URL('./queue-lock-worker.mjs', import.meta.url), {
    workerData: { path: join(fixture.dir, 'ws.db') },
  });
  const exited = once(locker, 'exit');
  await once(locker, 'message');
  let deadlineFired = false;
  const deadline = setTimeout(() => {
    deadlineFired = true;
    locker.postMessage('release');
  }, 1500);
  try {
    const pending = db.jobs.enqueue({ jobs: [], now: TS });
    const local = db.meta.init({ id: uuid(801), formatVersion: 1, name: 'Test', createdAt: TS });
    const read = await db.assets.list({ offset: 0, limit: 1 });
    expect(read.total).toBe(0);
    expect(deadlineFired, 'interactive read waited behind a worker holding or waiting for the writer lock').toBe(false);
    locker.postMessage('release');
    await Promise.all([pending, local]);
    expect(await db.meta.get()).toMatchObject({ name: 'Test' });
  } finally {
    clearTimeout(deadline);
    locker.postMessage('release');
    await exited;
    await db.close();
  }
}, 15000);
