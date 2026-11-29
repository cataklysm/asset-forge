import { describeError } from '../api';

/** Index counters and failed requests are read again after this delay, without overlapping reads. */
export const DUPLICATE_POLL_MS = 2000;

/**
 * One bounded IPC value. Background reads preserve the last successful value, coalesce invalidations and retry
 * failures. Key changes and deactivation invalidate old answers; they never cancel a newer request's answer.
 */
export class DuplicateValueReader<Request, Value> {
  private key = '';
  private request: Request | undefined;
  private data: Value | null = null;
  private dataKey: string | null = null;
  private error: string | null = null;
  private errorKey: string | null = null;
  private active = false;
  private running = false;
  private wanted = false;
  private generation = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  /** @param read bounded IPC operation @param changed publishes new values/errors @param periodic enables status polling */
  constructor(
    private readonly read: (request: Request) => Promise<Value>,
    private readonly changed: () => void,
    private readonly periodic = false,
  ) {}

  /** @param key current query identity @returns its last successful value, including during background reads */
  valueFor(key: string): Value | null {
    return this.dataKey === key ? this.data : null;
  }

  /** @param key current query identity @returns its latest error without discarding successful data */
  errorFor(key: string): string | null {
    return this.errorKey === key ? this.error : null;
  }

  /** @param key stable query identity @param request latest query parameters */
  setRequest(key: string, request: Request): void {
    this.request = request;
    if (this.key === key) return;
    this.key = key;
    this.refresh();
  }

  /** @param active false when hidden/unmounted; a restart also works under React StrictMode */
  setActive(active: boolean): void {
    if (this.active === active) return;
    this.active = active;
    if (active) this.refresh();
    else {
      this.generation++;
      this.wanted = false;
      clearTimeout(this.timer);
    }
  }

  /** Requests one current answer, or one follow-up when a request already runs. */
  refresh(): void {
    clearTimeout(this.timer);
    this.wanted = true;
    void this.run();
  }

  /** Runs at most one request; intervening invalidations collapse into the next read. */
  private async run(): Promise<void> {
    if (!this.active || this.running || !this.wanted || this.request === undefined) return;
    this.running = true;
    this.wanted = false;
    const key = this.key;
    const generation = this.generation;
    let failed = false;
    try {
      const value = await this.read(this.request);
      if (this.isCurrent(key, generation)) this.accept(key, value);
    } catch (cause) {
      failed = true;
      if (this.isCurrent(key, generation)) this.reject(key, cause);
    } finally {
      this.running = false;
      if (this.active) this.continue(failed);
    }
  }

  /** @param key captured query @param generation captured lifetime @returns whether an answer still belongs here */
  private isCurrent(key: string, generation: number): boolean {
    return this.active && this.key === key && this.generation === generation;
  }

  /** @param key current query @param value a schema-validated, bounded JSON response */
  private accept(key: string, value: Value): void {
    const same = this.dataKey === key && JSON.stringify(this.data) === JSON.stringify(value);
    const hadError = this.error !== null;
    if (!same) this.data = value;
    this.dataKey = key;
    this.error = null;
    this.errorKey = null;
    if (!same || hadError) this.changed();
  }

  /** @param key current query @param cause failed read; its previous value stays visible */
  private reject(key: string, cause: unknown): void {
    const message = describeError(cause);
    const changed = this.errorKey !== key || this.error !== message;
    this.errorKey = key;
    this.error = message;
    if (changed) this.changed();
  }

  /** @param failed true when the last read needs an automatic retry */
  private continue(failed: boolean): void {
    if (this.wanted) void this.run();
    else if (this.periodic || failed) this.timer = setTimeout(() => this.refresh(), DUPLICATE_POLL_MS);
  }
}
