import { appendFile } from 'node:fs/promises';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { setTimeout as pause } from 'node:timers/promises';
import { expect, it } from 'vitest';
import type { WorkspaceDatabase } from '@assetforge/core';
import { MIGRATIONS_FOLDER, openWorkspaceDatabase } from '../src/index.js';
import { closeFixture, openFixture, STORAGE, TS, TYPE_ID, uuid, type Fixture } from './asset-trash-fixtures.js';

const enabled = process.env.AF_DB_BENCHMARK === '1';
const assets = 2000;
const filesPerAsset = 5;
type Operation = 'rename-tag' | 'rebuild-index';

/** @param fixture temporary database @returns after metadata-only bulk setup, outside the measured interval */
function seed(fixture: Fixture): void {
  const insertAsset = fixture.handle.prepare(
    "insert into asset(id,name,type_id,status,created_at,updated_at) values(?,? ,?,'draft',?,?)",
  );
  const insertFile = fixture.handle.prepare(
    "insert into file(id,storage_id,asset_id,role,relative_path,original_name,mime_type,kind,status,imported_at) values(?,?,?,'reference',?,?,'image/png','image','complete',?)",
  );
  const insertTag = fixture.handle.prepare(
    "insert into file_tag(file_id,tag_id,origin,created_at) values(?,?,'manual',?)",
  );
  fixture.handle.transaction(() => {
    fixture.handle
      .prepare('insert into tag(id,name,display_name,created_at) values(?,?,?,?)')
      .run(uuid(900), 'steel', 'Steel', TS);
    for (let assetIndex = 0; assetIndex < assets; assetIndex++) {
      const assetId = uuid(10000 + assetIndex);
      insertAsset.run(assetId, `Asset ${assetIndex}`, TYPE_ID, TS, TS);
      for (let index = 0; index < filesPerAsset; index++) {
        const id = uuid(100000 + assetIndex * filesPerAsset + index);
        insertFile.run(id, STORAGE, assetId, `assets/${assetId}/${id}_image.png`, `image-${index}.png`, TS);
        insertTag.run(id, uuid(900), TS);
      }
    }
  })();
}

/** @param database tested connection @param operation measured operation @returns after it commits */
async function run(database: WorkspaceDatabase, operation: Operation): Promise<void> {
  if (operation === 'rename-tag')
    await database.tags.rename({ from: 'steel', name: 'metal', displayName: 'Metal', merge: false });
  else await database.ensureDerivedData();
}

/**
 * Includes timer delay after a synchronous operation returns; clearing the timer immediately would hide the stall.
 * @param operation tested operation
 * @returns wall time and largest delay of a 10ms event-loop timer
 */
async function measure(operation: () => Promise<void>) {
  let last = performance.now();
  let maxLagMs = 0;
  const timer = setInterval(() => {
    const current = performance.now();
    maxLagMs = Math.max(maxLagMs, current - last - 10);
    last = current;
  }, 10);
  try {
    await pause(20);
    const started = performance.now();
    await operation();
    const elapsedMs = performance.now() - started;
    await pause(20);
    return { elapsedMs: Math.round(elapsedMs), maxEventLoopLagMs: Math.round(maxLagMs) };
  } finally {
    clearInterval(timer);
  }
}

/** @param workers whether to offload @param operation measured operation @returns after checking and recording the run */
async function benchmark(workers: boolean, operation: Operation) {
  const fixture = await openFixture();
  let remote: WorkspaceDatabase | undefined;
  try {
    seed(fixture);
    if (workers)
      remote = await openWorkspaceDatabase(join(fixture.dir, 'ws.db'), MIGRATIONS_FOLDER, {
        databaseWorkerUrl: new URL('../.test-build/database-worker.mjs', import.meta.url),
      });
    const database = remote ?? fixture.db;
    // Warm the persistent writer using a no-change rename; process startup is excluded for both variants.
    await database.tags.rename({ from: 'steel', name: 'steel', displayName: 'Steel', merge: false });
    const timing = await measure(() => run(database, operation));
    const query = operation === 'rename-tag' ? 'metal' : 'steel';
    expect(await database.assets.list({ query, offset: 0, limit: 1 })).toMatchObject({ total: assets });
    expect(fixture.handle.pragma('foreign_key_check')).toEqual([]);
    const record = {
      variant: process.env.AF_DB_BENCHMARK_VARIANT ?? 'candidate',
      operation,
      workers,
      assets,
      files: assets * filesPerAsset,
      ...timing,
    };
    if (process.env.AF_DB_BENCHMARK_OUTPUT)
      await appendFile(process.env.AF_DB_BENCHMARK_OUTPUT, `${JSON.stringify(record)}\n`);
    console.info(JSON.stringify(record));
  } finally {
    await remote?.close();
    await closeFixture(fixture);
  }
}

for (const operation of ['rename-tag', 'rebuild-index'] as const)
  for (const workers of [false, true])
    it.skipIf(!enabled)(
      `measures ${operation} with ${workers ? 'workers' : 'main connection'}`,
      () => benchmark(workers, operation),
      120000,
    );
