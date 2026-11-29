import { Worker } from 'node:worker_threads';
import type { DuplicateDetail, DuplicatePage, DuplicateQuery } from '@assetforge/contracts';

/** Lazy read-only worker; a failed worker rejects callers and can be restarted on the next request. */
export class DuplicateReader {
  private worker: Worker | undefined;
  private nextId = 0;
  private closed = false;
  private pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }
  >();
  constructor(
    private readonly databaseFilePath: string,
    private readonly url: URL | undefined,
  ) {}
  search(query: DuplicateQuery): Promise<DuplicatePage> {
    return this.call('search', query) as Promise<DuplicatePage>;
  }
  group(query: DuplicateQuery & { id: string }): Promise<DuplicateDetail> {
    return this.call('group', query) as Promise<DuplicateDetail>;
  }
  private call(kind: string, query: DuplicateQuery): Promise<unknown> {
    if (this.closed || !this.url) return Promise.reject(new Error('Duplicate search is unavailable'));
    if (!this.worker) this.start();
    return new Promise((resolve, reject) => {
      const id = ++this.nextId;
      const timer = setTimeout(() => this.fail(), 30_000);
      this.pending.set(id, { resolve, reject, timer });
      this.worker!.postMessage({ id, kind, query });
    });
  }
  private start(): void {
    const worker = new Worker(this.url!, { workerData: { databaseFilePath: this.databaseFilePath } });
    this.worker = worker;
    worker.on('message', (answer: { id: number; result?: unknown; error?: boolean }) => {
      const task = this.pending.get(answer.id);
      if (!task) return;
      this.pending.delete(answer.id);
      clearTimeout(task.timer);
      if (answer.error) task.reject(new Error('Duplicate search failed'));
      else task.resolve(answer.result);
    });
    worker.on('error', () => {
      if (this.worker === worker) this.fail();
    });
    worker.on('exit', () => {
      if (this.worker === worker) this.fail();
    });
  }
  private fail(): void {
    const worker = this.worker;
    this.worker = undefined;
    if (worker) void worker.terminate();
    for (const task of this.pending.values()) {
      clearTimeout(task.timer);
      task.reject(new Error('Duplicate search stopped'));
    }
    this.pending.clear();
  }
  async close(): Promise<void> {
    this.closed = true;
    const worker = this.worker;
    this.worker = undefined;
    this.fail();
    await worker?.terminate();
  }
}
