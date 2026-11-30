import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { expect, it } from 'vitest';
import {
  purgeFiles,
  purgeAsset,
  trashFiles,
  type JobControl,
  type WorkspaceDatabase,
  type WorkspaceSession,
} from '@assetforge/core';
import { LocalFileSystemStorage } from '../../storage/src/local-storage.js';
import { addAsset, closeFixture, openFixture, STORAGE, TS, uuid, type Fixture } from './asset-trash-fixtures.js';
import { MIGRATIONS_FOLDER, openWorkspaceDatabase } from '../src/index.js';

/** Explicit opt-in: real files and a disposable SQLite database, never an existing workspace. */
const enabled = process.env.AF_DELETE_BENCHMARK === '1';
const count = Number(process.env.AF_DELETE_BENCHMARK_FILES ?? 1000);
if (enabled && (!Number.isSafeInteger(count) || count < 1 || count > 100000)) {
  throw new Error('AF_DELETE_BENCHMARK_FILES must be an integer between 1 and 100000');
}
const control: JobControl = { wake() {}, cancel: async () => {}, cancelAll: async () => 0 };
type Operation = 'trash-files' | 'purge-files' | 'purge-asset';

/** Times top-level repository methods without changing their sequencing or return values. */
function timedDatabase(database: WorkspaceDatabase, totals: { databaseMs: number; calls: number }): WorkspaceDatabase {
  return new Proxy(database, {
    get(target, key) {
      const repository = Reflect.get(target, key);
      if (repository === null || typeof repository !== 'object') return repository;
      return new Proxy(repository, {
        get(source, method) {
          const work = Reflect.get(source, method);
          return typeof work !== 'function' ? work : (...args: unknown[]) => timeCall(work, source, args, totals);
        },
      });
    },
  });
}

async function timeCall(
  work: (...args: unknown[]) => unknown,
  source: object,
  args: unknown[],
  totals: { databaseMs: number; calls: number },
) {
  const started = performance.now();
  totals.calls++;
  try {
    return await Reflect.apply(work, source, args);
  } finally {
    totals.databaseMs += performance.now() - started;
  }
}

/** Seeds metadata in one transaction so setup does not dominate the measured operation. */
async function seed(fixture: Fixture, operation: Operation) {
  const assetId = uuid(800);
  await addAsset(fixture, assetId, 'Benchmark asset');
  const directory = operation === 'purge-files' ? '.assetforge/trash' : `assets/${assetId}`;
  await mkdir(join(fixture.dir, directory), { recursive: true });
  const files = Array.from({ length: count }, (_, index) => ({ id: uuid(100000 + index), name: `image-${index}.png` }));
  const insert = fixture.handle
    .prepare(`insert into file(id,storage_id,asset_id,role,relative_path,original_name,mime_type,size_bytes,sha256,kind,status,imported_at,deleted_at)
    values(?,?,?,?,?,?,'image/png',32,?,'image','complete',?,?)`);
  fixture.handle.transaction(() => {
    for (const file of files)
      insert.run(
        file.id,
        STORAGE,
        operation === 'purge-files' ? null : assetId,
        operation === 'purge-files' ? null : 'reference',
        `${directory}/${file.id}_${file.name}`,
        file.name,
        'a'.repeat(64),
        TS,
        operation === 'purge-files' ? TS : null,
      );
  })();
  for (let offset = 0; offset < files.length; offset += 100)
    await Promise.all(
      files
        .slice(offset, offset + 100)
        .map((file) => writeFile(join(fixture.dir, directory, `${file.id}_${file.name}`), Buffer.alloc(32))),
    );
  if (operation === 'purge-asset') await fixture.db.assets.trash(assetId, TS);
  return { assetId, ids: files.map((file) => file.id) };
}

/** Measures complete operations, including safe filesystem work and database cleanup. */
async function benchmark(operation: Operation) {
  const fixture = await openFixture();
  let workerDatabase: WorkspaceDatabase | undefined;
  try {
    const { assetId, ids } = await seed(fixture, operation);
    if (process.env.AF_DELETE_BENCHMARK_WORKERS === '1') {
      workerDatabase = await openWorkspaceDatabase(join(fixture.dir, 'ws.db'), MIGRATIONS_FOLDER, {
        databaseWorkerUrl: new URL('../.test-build/database-worker.mjs', import.meta.url),
      });
      if (process.env.AF_DELETE_BENCHMARK_WARM === '1') {
        // Real workspace open already starts the writer for derived-data checks; the initial library page starts the reader.
        await workerDatabase.jobs.enqueue({ jobs: [], now: TS });
        await workerDatabase.files.list({ scope: { kind: 'all' }, offset: 0, limit: 1 });
      }
    }
    const totals = { databaseMs: 0, calls: 0 };
    const session: WorkspaceSession = {
      database: timedDatabase(workerDatabase ?? fixture.db, totals),
      storage: new LocalFileSystemStorage(fixture.dir),
      storageId: STORAGE,
      summary: { id: uuid(900), name: 'Deletion benchmark', rootPath: fixture.dir, lastOpenedAt: TS },
      imageProbe: { measure: async () => null },
      videoProbe: { measure: async () => null },
      now: () => new Date(TS),
      newId: fixture.newId,
    };
    const responsiveness = { last: performance.now(), maxLagMs: 0 };
    const timer = setInterval(() => {
      const current = performance.now();
      responsiveness.maxLagMs = Math.max(responsiveness.maxLagMs, current - responsiveness.last - 10);
      responsiveness.last = current;
    }, 10);
    const started = performance.now();
    try {
      if (operation === 'purge-asset')
        expect(await purgeAsset(session, control, assetId)).toMatchObject({ purged: true, failed: 0 });
      else {
        const result =
          operation === 'trash-files'
            ? await trashFiles(session, control, ids)
            : await purgeFiles(session, control, ids);
        expect(result).toHaveLength(count);
        expect(result.every((item) => item.error === null)).toBe(true);
      }
    } finally {
      clearInterval(timer);
    }
    const elapsedMs = performance.now() - started;
    const remaining = (fixture.handle.prepare('select count(*) count from file').get() as { count: number }).count;
    expect(remaining).toBe(operation === 'trash-files' ? count : 0);
    expect(fixture.handle.pragma('foreign_key_check')).toEqual([]);
    expect((fixture.handle.prepare('select count(*) count from file_move').get() as { count: number }).count).toBe(0);
    expect((fixture.handle.prepare('select count(*) count from file_purge').get() as { count: number }).count).toBe(0);
    expect(await session.storage.list('.assetforge/trash')).toHaveLength(operation === 'trash-files' ? count : 0);
    expect(await session.storage.list(`assets/${assetId}`)).toEqual([]);
    const record = {
      variant: process.env.AF_DELETE_BENCHMARK_VARIANT ?? 'baseline',
      operation,
      files: count,
      elapsedMs: Math.round(elapsedMs),
      databaseMs: Math.round(totals.databaseMs),
      repositoryCalls: totals.calls,
      maxEventLoopLagMs: Math.round(responsiveness.maxLagMs),
      workers: workerDatabase !== undefined,
      warmed: process.env.AF_DELETE_BENCHMARK_WARM === '1',
      filesPerSecond: Math.round(count / (elapsedMs / 1000)),
      remaining,
    };
    console.info(JSON.stringify(record));
    if (process.env.AF_DELETE_BENCHMARK_OUTPUT)
      await appendFile(process.env.AF_DELETE_BENCHMARK_OUTPUT, `${JSON.stringify(record)}\n`);
  } finally {
    await workerDatabase?.close();
    await closeFixture(fixture);
  }
}

for (const operation of ['trash-files', 'purge-files', 'purge-asset'] as const)
  it.skipIf(!enabled)(`measures ${operation} with ${count} real files`, () => benchmark(operation), 120000);
