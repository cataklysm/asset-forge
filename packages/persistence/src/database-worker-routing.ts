import type { WorkspaceDatabase } from '@assetforge/core';
import type { DatabaseOperation, DatabaseOperations } from './database-operations.js';
import { DatabaseWorkerClient } from './database-worker-client.js';
import type { DatabaseWrites } from './database-writes.js';

/** Repositories with expensive, serializable operations; synchronous settlement callbacks stay local. */
type RoutedRepositories = Pick<
  WorkspaceDatabase,
  'files' | 'fileSets' | 'fileMoves' | 'assets' | 'tags' | 'jobs' | 'siteCrawls'
>;

/**
 * Reuses a writer and a separate query-only reader, so large mutations do not queue interactive reads behind them.
 * All writes are called beneath DatabaseWrites.guard; inWorker holds its native-lock protection until the response.
 */
export class DatabaseWorkers {
  private readonly writer: DatabaseWorkerClient;
  private readonly reader: DatabaseWorkerClient;

  /**
   * @param url built worker
   * @param databaseFilePath captured workspace path
   * @param writes shared write coordinator
   */
  constructor(
    url: URL,
    databaseFilePath: string,
    private readonly writes: DatabaseWrites,
  ) {
    this.writer = new DatabaseWorkerClient(url, { databaseFilePath, mode: 'writer' });
    this.reader = new DatabaseWorkerClient(url, { databaseFilePath, mode: 'reader' });
  }

  /** @param repositories unguarded repositories whose heavy operations are replaced */
  route(repositories: RoutedRepositories): void {
    this.routeFiles(repositories);
    this.routeLibrary(repositories);
    this.routeJobs(repositories);
  }

  /** @param repositories file lifecycle repositories */
  private routeFiles(repositories: RoutedRepositories): void {
    Object.assign(repositories.fileSets, {
      list: this.read('fileSets.list'),
      get: this.read('fileSets.get'),
      create: this.write('fileSets.create'),
      rename: this.write('fileSets.rename'),
      remove: this.write('fileSets.remove'),
      addFiles: this.write('fileSets.addFiles'),
      removeFiles: this.write('fileSets.removeFiles'),
    });
    Object.assign(repositories.files, {
      list: this.read('files.list'),
      purge: this.write('files.purge'),
      purgeAttached: this.write('files.purgeAttached'),
      forgetPurge: this.write('files.forgetPurge'),
      setPlacement: this.write('files.setPlacement'),
      markComplete: this.write('files.markComplete'),
      markFailed: this.write('files.markFailed'),
    });
    repositories.fileMoves.commit = this.write('fileMoves.commit');
    repositories.fileMoves.commitMany = this.write('fileMoves.commitMany');
    repositories.fileMoves.begin = this.write('fileMoves.begin');
    repositories.fileMoves.abort = this.write('fileMoves.abort');
  }

  /** @param repositories library browsing and tagging */
  private routeLibrary(repositories: RoutedRepositories): void {
    Object.assign(repositories.assets, {
      list: this.read('assets.list'),
      getDetail: this.read('assets.getDetail'),
      listTrashed: this.read('assets.listTrashed'),
      getTrashed: this.read('assets.getTrashed'),
      findByName: this.read('assets.findByName'),
      merge: this.write('assets.merge'),
    });
    Object.assign(repositories.tags, {
      suggest: this.read('tags.suggest'),
      usage: this.read('tags.usage'),
      rename: this.write('tags.rename'),
      addToFiles: this.write('tags.addToFiles'),
      removeFromFiles: this.write('tags.removeFromFiles'),
      addToFile: this.write('tags.addToFile'),
      removeFromFile: this.write('tags.removeFromFile'),
      addToAsset: this.write('tags.addToAsset'),
      removeFromAsset: this.write('tags.removeFromAsset'),
    });
  }

  /** @param repositories queues and their activity lookups */
  private routeJobs(repositories: RoutedRepositories): void {
    Object.assign(repositories.jobs, {
      list: this.read('jobs.list'),
      operations: this.read('jobs.operations'),
      enqueue: this.write('jobs.enqueue'),
      activeIdsOfType: this.read('jobs.activeIdsOfType'),
      hasActiveDownloadForProfile: this.read('jobs.hasActiveDownloadForProfile'),
    });
    repositories.siteCrawls.enqueueDownloads = this.write('siteCrawls.enqueueDownloads');
  }

  /**
   * @param batchSize records per maintenance transaction
   * @returns after every derived-data batch commits
   */
  derive(batchSize?: number): Promise<void> {
    return this.writes.inWorker(() => this.writer.call('maintenance.derive', batchSize));
  }

  /** @returns after both native connections close, including accepted reader requests */
  async close(): Promise<void> {
    await Promise.all([this.writer.close(), this.reader.close()]);
  }

  /**
   * @param operation read operation
   * @returns its typed remote adapter
   */
  private read<Operation extends DatabaseOperation>(operation: Operation): DatabaseOperations[Operation] {
    return ((...parameters: Parameters<DatabaseOperations[Operation]>) =>
      this.reader.call(operation, ...parameters)) as unknown as DatabaseOperations[Operation];
  }

  /**
   * @param operation mutation
   * @returns its typed adapter beneath the shared write guard
   */
  private write<Operation extends DatabaseOperation>(operation: Operation): DatabaseOperations[Operation] {
    return ((...parameters: Parameters<DatabaseOperations[Operation]>) =>
      this.writes.inWorker<unknown>(
        () => this.writer.call(operation, ...parameters) as Promise<unknown>,
      )) as unknown as DatabaseOperations[Operation];
  }
}
