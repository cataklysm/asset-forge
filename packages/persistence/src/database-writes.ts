/** Repository methods that only read SQLite; new mutation methods are guarded by default. */
const READ_METHODS = new Set([
  'get',
  'getForDeletion',
  'listPurgePaths',
  'operations',
  'getPrimary',
  'list',
  'page',
  'count',
  'counts',
  'getCover',
  'getDetail',
  'getVersion',
  'getProposal',
  'findByKey',
  'hasVersion',
  'latestVersion',
  'getByAsset',
  'getStepContext',
  'suggest',
  'usage',
  'listForAsset',
  'listByAsset',
  'listByProject',
  'countByAsset',
  'listByStatus',
  'nextRunAfter',
  'waitingByLane',
  'latestPayloadOfLane',
  'countActiveInLane',
  'latestForFile',
  'activeForFile',
  'activeIdsOfType',
  'hasActiveDownloadForProfile',
  'listTrashed',
  'getTrashed',
  'findByName',
  'byJob',
  'madeBy',
  'resultsOf',
  'editRank',
  'recentPrompts',
  'listPendingDownloadIds',
  'listPurgedIds',
  'countTrashed',
  'listTrashedIds',
  'listByFile',
  'findCompleteFileByUrl',
  'knownUrls',
  'locationsForUrls',
  'completeOriginalNames',
  'downloadProgress',
  'listSummaries',
  'hasActiveProfile',
  'memberStates',
  'setsOfFile',
  'stats',
  'pending',
  'search',
  'group',
]);

/**
 * Coordinates the main connection with a queue writer's separate connection. Waiting for a write is asynchronous;
 * WAL reads continue. This also prevents scheduler/file writes from synchronously waiting on the worker's lock.
 */
export class DatabaseWrites {
  private tail: Promise<void> = Promise.resolve();
  private closing = false;
  private workerActive = false;

  /** @param work a main-connection mutation or a worker operation @returns its result in write order */
  run<T>(work: () => Promise<T>): Promise<T> {
    if (this.closing) return Promise.reject(new Error('The database is closing'));
    const pending = this.tail.then(work);
    this.tail = pending.then(
      () => {},
      () => {},
    );
    return pending;
  }

  /** @param work worker insertion @returns after the worker releases its connection */
  async inWorker<T>(work: () => Promise<T>): Promise<T> {
    this.workerActive = true;
    try {
      return await work();
    } finally {
      this.workerActive = false;
    }
  }

  /** Stops accepting writes and drains operations accepted before close. */
  async close(): Promise<void> {
    this.closing = true;
    await this.tail;
  }

  /**
   * The sole synchronous repository mutation is a settlement callback, called inside guarded job transitions.
   * @throws Error if it is incorrectly called outside that transition while a worker owns the writer lock
   */
  assertSynchronousWrite(): void {
    if (this.workerActive) throw new Error('A synchronous settlement requires the database write gate');
  }

  /** @param repository original methods @returns methods with mutations serialized through this gate */
  guard<T extends object>(repository: T): T {
    return new Proxy(repository, {
      get: (target, property, receiver) => {
        const method: unknown = Reflect.get(target, property, receiver);
        if (typeof method !== 'function' || READ_METHODS.has(String(property))) return method;
        if (property === 'settle')
          return (...parameters: unknown[]) => {
            this.assertSynchronousWrite();
            return Reflect.apply(method, target, parameters);
          };
        return (...parameters: unknown[]) => this.run(() => Reflect.apply(method, target, parameters));
      },
    });
  }
}

/**
 * @param repositories workspace repositories
 * @param writes shared write gate
 * @returns guarded repository set
 */
export function guardRepositories<T extends Record<string, object>>(repositories: T, writes: DatabaseWrites): T {
  return Object.fromEntries(
    Object.entries(repositories).map(([name, repository]) => [name, writes.guard(repository)]),
  ) as T;
}
