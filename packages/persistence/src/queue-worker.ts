import { parentPort, workerData } from 'node:worker_threads';
import { AssetForgeError } from '@assetforge/core';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { createJobRepository } from './job-repository.js';
import type { QueueInsertionRequest, QueueInsertionResult } from './queue-insertion.js';
import { enqueueCrawlDownloads } from './site-crawl-downloads.js';
import { registerSqlFunctions } from './sql-functions.js';

/**
 * Uses existing transactional queue logic over its own connection. It never migrates, sweeps files or opens sessions.
 * @param request trusted persistence request
 * @returns inserted job ids
 */
async function insert(request: QueueInsertionRequest): Promise<string[]> {
  const sqlite = new Database(request.path, { fileMustExist: true });
  try {
    sqlite.pragma('foreign_keys = ON');
    registerSqlFunctions(sqlite);
    const database = drizzle(sqlite);
    // Acquire the writer lock before reading dedupe keys; upgrading a deferred read transaction can fail
    // immediately with SQLITE_BUSY_SNAPSHOT instead of honoring the worker connection's busy timeout.
    sqlite.exec('BEGIN IMMEDIATE');
    const ids =
      request.crawl === undefined
        ? await createJobRepository(database).enqueue({ jobs: request.jobs, now: request.now })
        : await enqueueCrawlDownloads(database, request.crawl.id, request.jobs, request.crawl.knownUrls, request.now);
    sqlite.exec('COMMIT');
    return ids;
  } finally {
    if (sqlite.inTransaction) sqlite.exec('ROLLBACK');
    sqlite.close();
  }
}

/**
 * @param request captured operation
 * @returns safe queue result, without raw native errors
 */
async function answer(request: QueueInsertionRequest): Promise<QueueInsertionResult> {
  try {
    return { ok: true, ids: await insert(request) };
  } catch (error) {
    const code = error instanceof AssetForgeError ? error.code : 'internal_error';
    return { ok: false, code: code === 'validation_failed' || code === 'invalid_operation' ? code : 'internal_error' };
  }
}

if (parentPort === null) throw new Error('queue-worker must run in a worker thread');
parentPort.postMessage(await answer(workerData as QueueInsertionRequest));
