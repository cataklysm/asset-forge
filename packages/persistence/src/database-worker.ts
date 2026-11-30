import { parentPort, workerData } from 'node:worker_threads';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { AssetForgeError, SerialQueue } from '@assetforge/core';
import { createDatabaseOperations, DATABASE_READ_OPERATIONS } from './database-operations.js';
import type {
  DatabaseWorkerOptions,
  DatabaseWorkerRequest,
  DatabaseWorkerResponse,
} from './database-worker-protocol.js';
import { registerSqlFunctions } from './sql-functions.js';

if (parentPort === null) throw new Error('database-worker must run in a worker thread');
const port = parentPort;
const options = workerData as DatabaseWorkerOptions;
const sqlite = new Database(options.databaseFilePath, { fileMustExist: true, readonly: options.mode === 'reader' });
sqlite.pragma('foreign_keys = ON');
if (options.mode === 'reader') sqlite.pragma('query_only = ON');
registerSqlFunctions(sqlite);
const operations = createDatabaseOperations(drizzle(sqlite));
const queue = new SerialQueue();

/**
 * Executes only allowed operations, keeping the writer lock before any transactional read for mutations.
 * @param request trusted persistence request
 * @returns safe result or fixed error
 */
async function answer(request: DatabaseWorkerRequest): Promise<DatabaseWorkerResponse> {
  try {
    if (!Number.isSafeInteger(request.id) || !Object.hasOwn(operations, request.operation))
      throw new Error('Unknown operation');
    const read = DATABASE_READ_OPERATIONS.has(request.operation);
    if (options.mode === 'reader' && !read) throw new Error('Read-only worker');
    // Maintenance yields between independently committed batches; it must not be enclosed in one outer transaction.
    const transaction = !read && request.operation !== 'maintenance.derive';
    if (transaction) sqlite.exec('BEGIN IMMEDIATE');
    try {
      const operation = operations[request.operation] as (...parameters: unknown[]) => Promise<unknown>;
      const result = await operation(...request.parameters);
      if (transaction) sqlite.exec('COMMIT');
      return { id: request.id, ok: true, result };
    } finally {
      if (sqlite.inTransaction) sqlite.exec('ROLLBACK');
    }
  } catch (error) {
    return error instanceof AssetForgeError
      ? { id: request.id, ok: false, code: error.code, message: error.message }
      : { id: request.id, ok: false, code: 'internal_error', message: 'The database operation failed' };
  }
}

/** @param request one operation or graceful shutdown @returns after its response or connection close */
async function handle(request: DatabaseWorkerRequest | { close: true }): Promise<void> {
  if ('close' in request) {
    sqlite.close();
    port.close();
    return;
  }
  port.postMessage(await answer(request));
}

port.on('message', (request: DatabaseWorkerRequest | { close: true }) => {
  void queue
    .run(() => handle(request))
    .catch(() => {
      throw new Error('Database worker failed');
    });
});
