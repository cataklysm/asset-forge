import { Worker } from 'node:worker_threads';
import { ErrorCodeSchema } from '@assetforge/contracts';
import { AssetForgeError, InvalidOperationError, NotFoundError, ValidationFailedError } from '@assetforge/core';
import type { DatabaseOperation, DatabaseOperations } from './database-operations.js';
import type { DatabaseWorkerOptions, DatabaseWorkerResponse } from './database-worker-protocol.js';

/** A correlated in-flight request and its deadline. */
interface PendingOperation {
  resolve(value: unknown): void;
  reject(error: Error): void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * A lazy, persistent connection owner. A failed worker poisons this client until workspace reopen; writes are never
 * retried automatically because their commit may have succeeded before the response was lost.
 */
export class DatabaseWorkerClient {
  private worker: Worker | undefined;
  private nextId = 0;
  private pending = new Map<number, PendingOperation>();
  private closing = false;
  private failure: Error | undefined;
  private exiting: Promise<void> | undefined;
  private finishExit: (() => void) | undefined;
  private shutdown: Promise<void> | undefined;

  /**
   * @param url built worker
   * @param options captured workspace connection
   * @param timeoutMs operation deadline
   */
  constructor(
    private readonly url: URL,
    private readonly options: DatabaseWorkerOptions,
    private readonly timeoutMs = 120_000,
  ) {}

  /**
   * @param operation allowed database operation
   * @param parameters its serializable inputs
   * @returns its typed result after commit, or an application error
   */
  call<Operation extends DatabaseOperation>(
    operation: Operation,
    ...parameters: Parameters<DatabaseOperations[Operation]>
  ): ReturnType<DatabaseOperations[Operation]> {
    return this.request(operation, parameters) as ReturnType<DatabaseOperations[Operation]>;
  }

  /**
   * Drains accepted operations, closes the connection and waits for worker exit.
   * @returns after connection release
   */
  close(): Promise<void> {
    if (!this.shutdown) {
      this.closing = true;
      this.shutdown = this.drain();
    }
    return this.shutdown;
  }

  /**
   * @param operation allowed operation
   * @param parameters inputs
   * @returns its response
   */
  private request(operation: DatabaseOperation, parameters: unknown[]): Promise<unknown> {
    if (this.closing || this.failure) return Promise.reject(this.failure ?? new Error('The database is closing'));
    try {
      if (!this.worker) this.start();
    } catch {
      return Promise.reject(new Error('Could not start the database worker'));
    }
    return new Promise((resolve, reject) => {
      const id = ++this.nextId;
      const timer = setTimeout(() => this.fail(), this.timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.worker!.postMessage({ id, operation, parameters });
      } catch {
        this.fail();
      }
    });
  }

  /** Starts one connection owner, reused until close. */
  private start(): void {
    const worker = new Worker(this.url, { workerData: this.options });
    this.worker = worker;
    this.exiting = new Promise((resolve) => {
      this.finishExit = resolve;
    });
    worker.on('message', (response: unknown) => this.receive(response));
    worker.on('error', () => this.fail());
    worker.on('exit', () => {
      this.finishExit?.();
      if (!this.closing || this.pending.size > 0) this.fail();
    });
  }

  /** @param input response envelope from the connection owner */
  private receive(input: unknown): void {
    if (!isResponse(input)) {
      this.fail();
      return;
    }
    const response = input;
    const pending = this.pending.get(response.id);
    if (!pending || this.failure) return;
    clearTimeout(pending.timer);
    this.pending.delete(response.id);
    if (response.ok) pending.resolve(response.result);
    else pending.reject(applicationError(response));
  }

  /** Rejects callers only after termination releases the writer connection and its possible transaction. */
  private fail(): void {
    if (this.failure) return;
    this.failure = new Error('The database worker stopped; reopen the workspace before retrying');
    void this.terminateAndReject();
  }

  /** @returns after every accepted caller has been rejected and the connection is released */
  private async terminateAndReject(): Promise<void> {
    await this.worker?.terminate().catch(() => undefined);
    await this.exiting;
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(this.failure!);
    }
    this.pending.clear();
  }

  /** @returns after all accepted work completes and the worker exits */
  private async drain(): Promise<void> {
    if (!this.worker) return;
    if (!this.failure) this.worker.postMessage({ close: true });
    await this.exiting;
  }
}

/**
 * @param input worker message
 * @returns whether it has a correlation id and a safe response envelope
 */
function isResponse(input: unknown): input is DatabaseWorkerResponse {
  if (input === null || typeof input !== 'object') return false;
  const response = input as Record<string, unknown>;
  if (!Number.isSafeInteger(response.id) || typeof response.ok !== 'boolean') return false;
  return (
    response.ok === true || (typeof response.message === 'string' && ErrorCodeSchema.safeParse(response.code).success)
  );
}

/**
 * @param response safe error response
 * @returns errors retain instanceof behavior across the worker boundary
 */
function applicationError(response: Extract<DatabaseWorkerResponse, { ok: false }>): Error {
  if (response.code === 'not_found') return new NotFoundError(response.message);
  if (response.code === 'invalid_operation') return new InvalidOperationError(response.message);
  if (response.code === 'validation_failed') return new ValidationFailedError(response.message);
  return new AssetForgeError(response.code, response.message);
}
