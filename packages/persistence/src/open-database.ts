import { existsSync, mkdirSync } from 'node:fs';
import { createDuplicateRepository } from './duplicate-repository.js';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BackupError, type WorkspaceDatabase, type DuplicateRepository } from '@assetforge/core';
import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import type { BackupChecker } from './backup-check.js';
import { snapshotOpenDatabase, sweepLocalTemporary } from './database-snapshot.js';
import { migrateWithBackup, type BackupOptions } from './migrate-with-backup.js';
import { RunningSnapshots } from './running-snapshots.js';
import { DatabaseWrites, guardRepositories } from './database-writes.js';
import { insertInWorker, QUEUE_WORKER_THRESHOLD } from './queue-insertion.js';
import { DatabaseWorkers } from './database-worker-routing.js';
import { createAssetRepository } from './asset-repository.js';
import { createAssetSourceRepository } from './asset-source-repository.js';
import { createAssetTypeRepository } from './asset-type-repository.js';
import { ensureDerivedData, type DerivedDataOptions } from './derived-data.js';
import { createAnalysisTargetReader } from './analysis-target-reader.js';
import { createCaptionRepository } from './caption-repository.js';
import { createCaptionTargetReader } from './caption-target-reader.js';
import { createFileAnalysisRepository } from './file-analysis-repository.js';
import { createFileMoveRepository } from './file-move-repository.js';
import { createFileOriginRepository } from './file-origin-repository.js';
import { createFileRepository } from './file-repository.js';
import { createGenerationRepository } from './generation-repository.js';
import { createJobRepository } from './job-repository.js';
import { createSiteCrawlRepository } from './site-crawl-repository.js';
import { createMetaRepository } from './meta-repository.js';
import { createAssetRelationRepository } from './asset-relation-repository.js';
import { createProjectAssetRepository } from './project-asset-repository.js';
import { createProjectRepository } from './project-repository.js';
import { createPromptRepository } from './prompt-repository.js';
import { registerSqlFunctions } from './sql-functions.js';
import { createStorageRepository } from './storage-repository.js';
import { createTrainingSetRepository } from './training-set-repository.js';
import { createFileSetRepository } from './file-set-repository.js';
import { createTagRepository } from './tag-repository.js';
import { createAssetWorkflowRepository } from './asset-workflow-repository.js';
import { createWorkflowTemplateRepository } from './workflow-template-repository.js';

/** The migrations shipped with this package. */
export const MIGRATIONS_FOLDER = fileURLToPath(new URL('../migrations', import.meta.url));

/** The options of `openWorkspaceDatabase`. */
export interface OpenWorkspaceDatabaseOptions {
  /** Persistent heavy-operation workers; one serialized writer and one query-only WAL reader. */
  databaseWorkerUrl?: URL;
  /** Read-only duplicate matching worker. */
  duplicateWorkerUrl?: URL;
  /** Built queue worker; large job insertions use a separate connection while main writes wait asynchronously. */
  queueWorkerUrl?: URL;
  /** The options of the derived data step. */
  derivedData?: DerivedDataOptions;
  /** The options of the backup before pending migrations. */
  backup?: BackupOptions;
  /** The backup check of a snapshot; without it every snapshot fails with `backup_failed`. */
  check?: BackupChecker;
}

/**
 * Opens (and creates) the workspace database: WAL, foreign keys, the SQL functions, a backup when an existing
 * database has pending migrations, and the migrations; then wires every repository. A failure closes the
 * connection again.
 *
 * @param databaseFilePath the database file; its directory is created
 * @param migrationsFolder the migrations to apply
 * @param options the options of the derived data step and of the backup
 * @returns the workspace database
 * @throws InvalidOperationError when the backup before pending migrations cannot be made; nothing is migrated then
 * @throws DatabaseUpdateFailedError when a migration fails; it was rolled back
 */
export async function openWorkspaceDatabase(
  databaseFilePath: string,
  migrationsFolder: string,
  options: OpenWorkspaceDatabaseOptions = {},
): Promise<WorkspaceDatabase> {
  const existed = existsSync(databaseFilePath);
  mkdirSync(dirname(databaseFilePath), { recursive: true });
  await sweepLocalTemporary(dirname(databaseFilePath));
  const sqlite = new Database(databaseFilePath);
  try {
    sqlite.pragma('journal_mode = WAL');
    sqlite.pragma('foreign_keys = ON');
    registerSqlFunctions(sqlite);
    const database = drizzle(sqlite);
    await migrateWithBackup(sqlite, database, { databaseFilePath, migrationsFolder, existed, backup: options.backup });
    return workspaceDatabase({ sqlite, database, databaseFilePath, options });
  } catch (error) {
    closeQuietly(sqlite);
    throw error;
  }
}

/**
 * Closes a connection whose open failed. A failing close is swallowed, so the caller sees why the open failed.
 *
 * @param sqlite the connection
 * @returns nothing
 */
function closeQuietly(sqlite: Database.Database): void {
  try {
    sqlite.close();
  } catch {
    // The open error is the one that matters; a close that fails as well adds nothing the caller can act on.
  }
}

/** What `workspaceDatabase` wires the repositories over. */
interface OpenedDatabase {
  /** The connection. */
  sqlite: Database.Database;
  /** The Drizzle handle over it. */
  database: BetterSQLite3Database;
  /** The database file. */
  databaseFilePath: string;
  /** The options of the derived data step and the snapshot check, read when they run. */
  options: OpenWorkspaceDatabaseOptions;
}

/**
 * Every repository over the opened database, with the derived data step, the snapshot and close. Close first stops
 * the running snapshots and waits until they settled, so none runs on a closed connection. Close first stops the
 * running snapshots and waits until they settled, so none runs on a closed connection.
 *
 * @param opened the connection, its Drizzle handle, the file and the options
 * @returns the workspace database
 */
function workspaceDatabase(opened: OpenedDatabase): WorkspaceDatabase {
  const { sqlite, database, databaseFilePath, options } = opened;
  const snapshots = new RunningSnapshots();
  const writes = new DatabaseWrites();
  const repositories = {
    meta: createMetaRepository(database),
    storages: createStorageRepository(database),
    files: createFileRepository(database),
    fileSets: createFileSetRepository(database),
    fileMoves: createFileMoveRepository(database),
    assetTypes: createAssetTypeRepository(database),
    projects: createProjectRepository(database),
    assets: createAssetRepository(database),
    projectAssets: createProjectAssetRepository(database),
    relations: createAssetRelationRepository(database),
    workflowTemplates: createWorkflowTemplateRepository(database),
    assetWorkflows: createAssetWorkflowRepository(database),
    tags: createTagRepository(database),
    assetSources: createAssetSourceRepository(database),
    fileOrigins: createFileOriginRepository(database),
    jobs: createJobRepository(database),
    siteCrawls: createSiteCrawlRepository(database),
    analyses: createFileAnalysisRepository(database),
    analysisTargets: createAnalysisTargetReader(database),
    captions: createCaptionRepository(database),
    captionTargets: createCaptionTargetReader(database),
    generations: createGenerationRepository(database),
    prompts: createPromptRepository(database),
    trainingSets: createTrainingSetRepository(database),
    duplicates: createDuplicateRepository(sqlite, databaseFilePath, options.duplicateWorkerUrl),
  };
  const workers = options.databaseWorkerUrl
    ? new DatabaseWorkers(options.databaseWorkerUrl, databaseFilePath, writes)
    : undefined;
  if (workers) workers.route(repositories);
  else configureQueueWorker(repositories, opened, writes);
  const initialVersion = sqlite.pragma('data_version', { simple: true }) as number;
  return {
    ...(options.queueWorkerUrl === undefined && !workers ? repositories : guardRepositories(repositories, writes)),
    ensureDerivedData: () => deriveWorkspaceData(opened, writes, workers),
    changeCount() {
      const ownChanges = (sqlite.prepare('select total_changes() as n').get() as { n: number }).n;
      return ownChanges + (sqlite.pragma('data_version', { simple: true }) as number) - initialVersion;
    },
    snapshot: ({ signal }) => snapshots.track(signal, (combined) => snapshotOf(opened, combined)),
    close: () => closeIndexedDatabase(repositories.duplicates, sqlite, snapshots, writes, workers),
  };
}

/**
 * Uses the worker in the app; synchronous test hooks keep the in-process implementation.
 * @param opened workspace connection and maintenance options
 * @param writes shared writer coordinator
 * @param workers optional persistent connection owners
 * @returns after maintenance commits
 */
function deriveWorkspaceData(opened: OpenedDatabase, writes: DatabaseWrites, workers?: DatabaseWorkers): Promise<void> {
  const options = opened.options.derivedData;
  return writes.run(() =>
    workers && !options?.afterBatch ? workers.derive(options?.batchSize) : ensureDerivedData(opened.database, options),
  );
}

/**
 * Stops workers before snapshots and the main connection close.
 * @param duplicates read-only duplicate worker
 * @param sqlite main connection
 * @param snapshots active backups
 * @param writes accepted mutations
 * @param workers optional persistent workers
 * @returns after all connections release the database
 */
async function closeIndexedDatabase(
  duplicates: DuplicateRepository,
  sqlite: Database.Database,
  snapshots: RunningSnapshots,
  writes: DatabaseWrites,
  workers?: DatabaseWorkers,
): Promise<void> {
  await duplicates.dispose();
  await writes.close();
  await workers?.close();
  await closeAfterWrites(sqlite, snapshots, writes);
}

/**
 * @param repositories raw queue methods
 * @param opened connection configuration
 * @param writes shared lock coordinator
 */
function configureQueueWorker(
  repositories: Pick<WorkspaceDatabase, 'jobs' | 'siteCrawls'>,
  opened: OpenedDatabase,
  writes: DatabaseWrites,
): void {
  const workerUrl = opened.options.queueWorkerUrl;
  if (workerUrl === undefined) return;
  const enqueue = repositories.jobs.enqueue;
  const enqueueDownloads = repositories.siteCrawls.enqueueDownloads;
  repositories.jobs.enqueue = (request) =>
    request.jobs.length < QUEUE_WORKER_THRESHOLD
      ? enqueue(request)
      : writes.inWorker(() => insertInWorker(workerUrl, { path: opened.databaseFilePath, ...request }));
  repositories.siteCrawls.enqueueDownloads = (id, jobs, knownUrls, now) =>
    jobs.length + knownUrls.length < QUEUE_WORKER_THRESHOLD
      ? enqueueDownloads(id, jobs, knownUrls, now)
      : writes.inWorker(() =>
          insertInWorker(workerUrl, { path: opened.databaseFilePath, jobs, now, crawl: { id, knownUrls } }),
        );
}

/**
 * @param sqlite connection
 * @param snapshots running snapshots
 * @param writes accepted mutations
 * @returns after every writer and snapshot exited
 */
async function closeAfterWrites(
  sqlite: Database.Database,
  snapshots: RunningSnapshots,
  writes: DatabaseWrites,
): Promise<void> {
  await writes.close();
  await closeAfterSnapshots(sqlite, snapshots);
}

/**
 * A snapshot of the opened database through its check.
 *
 * @param opened the connection, the file and the options
 * @param signal aborts the copy and the check
 * @returns the checked snapshot
 * @throws BackupError `backup_failed` when the database was opened without a check, or the snapshot failed
 */
function snapshotOf(opened: OpenedDatabase, signal: AbortSignal): ReturnType<WorkspaceDatabase['snapshot']> {
  const check = opened.options.check;
  if (check === undefined) return snapshotWithoutCheck();
  return snapshotOpenDatabase(opened.sqlite, opened.databaseFilePath, check, signal);
}

/**
 * Stops the running snapshots, waits until they settled and closes the connection; a second call does nothing.
 *
 * @param sqlite the connection
 * @param snapshots the snapshots running on it
 * @returns resolves once closed
 */
async function closeAfterSnapshots(sqlite: Database.Database, snapshots: RunningSnapshots): Promise<void> {
  await snapshots.stopAll();
  if (sqlite.open) sqlite.close();
}

/**
 * The snapshot of a database opened without a backup check: always fails.
 *
 * @returns never; always rejects with `backup_failed`
 */
async function snapshotWithoutCheck(): Promise<never> {
  throw new BackupError('backup_failed');
}
