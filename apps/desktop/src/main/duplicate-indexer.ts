import { IMAGE_FINGERPRINT_JOB, type WorkspaceManager, type WorkspaceSession } from '@assetforge/core';
import type { JobHost } from './job-host.js';

/** Debounced queue coordinator, scoped to the open workspace. The index itself survives app restarts. */
export class DuplicateIndexer {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running: Promise<void> | undefined;
  private stopped = true;
  private fastPending = false;
  constructor(
    private readonly manager: WorkspaceManager,
    private readonly host: JobHost,
    private readonly log: (line: string) => void,
  ) {}
  start(): void {
    if (!this.manager.current()) return;
    this.stopped = false;
    this.request();
  }
  request(): void {
    if (this.stopped || this.fastPending) return;
    if (this.timer) clearTimeout(this.timer);
    this.fastPending = true;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.fastPending = false;
      void this.tick();
    }, 250);
  }
  private async tick(): Promise<void> {
    if (this.running || this.stopped) return;
    this.running = this.pump();
    try {
      await this.running;
    } catch {
      this.log('Duplicate indexing could not be scheduled');
    } finally {
      this.running = undefined;
      if (!this.stopped && !this.timer)
        this.timer = setTimeout(() => {
          this.timer = undefined;
          void this.tick();
        }, 2000);
    }
  }
  private async pump(): Promise<void> {
    const inserted = await this.manager.read(enqueueFingerprintBatch);
    if (inserted.length) {
      this.host.changed();
      this.host.wake();
    }
  }
  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    this.fastPending = false;
    await this.running?.catch(() => {});
  }
}

/** Enqueues at most one scanner, using the queue's persistent active-key constraint. */
async function enqueueFingerprintBatch(session: WorkspaceSession): Promise<string[]> {
  const repository = session.database.duplicates;
  if ((await repository.stats()).paused) return [];
  await repository.prepare();
  if (!(await repository.pending()).length) return [];
  return session.database.jobs.enqueue({
    now: session.now().toISOString(),
    jobs: [
      {
        id: session.newId(),
        type: IMAGE_FINGERPRINT_JOB,
        resourceClass: 'cpu',
        fileId: null,
        lane: null,
        dedupeKey: 'duplicates:index:v1',
        payload: { v: 1 },
      },
    ],
  });
}
