import { Worker } from 'node:worker_threads';
import { InvalidOperationError, ValidationFailedError, type NewJob } from '@assetforge/core';

/** Large insertions leave the main event loop; small operations avoid paying a worker startup cost. */
export const QUEUE_WORKER_THRESHOLD = 100;

/** Internal worker request; the database path is supplied only by persistence, never by renderer IPC. */
export interface QueueInsertionRequest {
  path: string;
  jobs: readonly NewJob[];
  now: string;
  crawl?: { id: string; knownUrls: readonly string[] };
}

/** A bounded, path-free answer; unexpected native errors never cross the worker boundary. */
export type QueueInsertionResult =
  { ok: true; ids: string[] } | { ok: false; code: 'validation_failed' | 'invalid_operation' | 'internal_error' };

/**
 * Waits for exit as well as the answer, so close/restore never races a worker's open SQLite connection.
 * @param workerUrl built entry
 * @param request captured queue operation
 * @returns inserted job ids
 */
export function insertInWorker(workerUrl: URL, request: QueueInsertionRequest): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const state: { answer: unknown; failed: boolean } = { answer: undefined, failed: false };
    let worker: Worker;
    try {
      worker = new Worker(workerUrl, { workerData: request });
    } catch {
      reject(queueFailure());
      return;
    }
    const timeout = setTimeout(() => {
      state.failed = true;
      void worker.terminate();
    }, 120_000);
    worker.once('message', (answer: unknown) => {
      state.answer = answer;
    });
    worker.once('error', () => {
      state.failed = true;
    });
    worker.once('exit', (code) => {
      clearTimeout(timeout);
      try {
        if (state.failed || code !== 0) throw queueFailure();
        resolve(queueAnswer(state.answer, request.jobs));
      } catch (error) {
        reject(error);
      }
    });
  });
}

/** @returns a fixed error without file paths, URLs or native diagnostics */
function queueFailure(): Error {
  return new Error('Could not add jobs to the queue');
}

/**
 * @param answer worker output
 * @param jobs submitted jobs
 * @returns validated ids
 * @throws Error for failed or invalid output
 */
function queueAnswer(answer: unknown, jobs: readonly NewJob[]): string[] {
  if (typeof answer !== 'object' || answer === null) throw queueFailure();
  const result = answer as Partial<QueueInsertionResult>;
  if (!result.ok) {
    if ('code' in result && result.code === 'validation_failed')
      throw new ValidationFailedError('The extraction download is invalid');
    if ('code' in result && result.code === 'invalid_operation')
      throw new InvalidOperationError('This extraction no longer exists');
    throw queueFailure();
  }
  const allowed = new Set(jobs.map((job) => job.id));
  if (
    !Array.isArray(result.ids) ||
    !result.ids.every((id) => typeof id === 'string' && allowed.has(id)) ||
    new Set(result.ids).size !== result.ids.length
  )
    throw queueFailure();
  return result.ids;
}
