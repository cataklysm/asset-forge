import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { createAssetRepository } from './asset-repository.js';
import { createFileRepository } from './file-repository.js';
import { createFileSetRepository } from './file-set-repository.js';
import { createFileMoveRepository } from './file-move-repository.js';
import { createTagRepository } from './tag-repository.js';
import { createJobRepository } from './job-repository.js';
import { createSiteCrawlRepository } from './site-crawl-repository.js';
import { ensureDerivedData } from './derived-data.js';

/** Read operations may use an independent, query-only WAL connection during a writer's transaction. */
export const DATABASE_READ_OPERATIONS = new Set([
  'files.list',
  'fileSets.list',
  'fileSets.get',
  'assets.list',
  'assets.getDetail',
  'assets.listTrashed',
  'assets.getTrashed',
  'assets.findByName',
  'tags.suggest',
  'tags.usage',
  'jobs.list',
  'jobs.operations',
  'jobs.activeIdsOfType',
  'jobs.hasActiveDownloadForProfile',
]);

/**
 * Explicit worker dispatch table. The renderer cannot choose a database path, arbitrary repository method or SQL.
 * @param database worker-owned connection
 * @returns serializable operations; transaction callbacks stay on their original connection
 */
export function createDatabaseOperations(database: BetterSQLite3Database) {
  const files = createFileRepository(database);
  const fileSets = createFileSetRepository(database);
  const assets = createAssetRepository(database);
  const moves = createFileMoveRepository(database);
  const tags = createTagRepository(database);
  const jobs = createJobRepository(database);
  const crawls = createSiteCrawlRepository(database);
  return {
    'files.list': files.list,
    'fileSets.list': fileSets.list,
    'fileSets.get': fileSets.get,
    'fileSets.create': fileSets.create,
    'fileSets.rename': fileSets.rename,
    'fileSets.remove': fileSets.remove,
    'fileSets.addFiles': fileSets.addFiles,
    'fileSets.removeFiles': fileSets.removeFiles,
    'files.purge': files.purge,
    'files.purgeAttached': files.purgeAttached,
    'files.forgetPurge': files.forgetPurge,
    'files.setPlacement': files.setPlacement,
    'files.markComplete': files.markComplete,
    'files.markFailed': files.markFailed,
    'fileMoves.commit': moves.commit,
    'fileMoves.commitMany': moves.commitMany,
    'fileMoves.begin': moves.begin,
    'fileMoves.abort': moves.abort,
    'assets.list': assets.list,
    'assets.getDetail': assets.getDetail,
    'assets.listTrashed': assets.listTrashed,
    'assets.getTrashed': assets.getTrashed,
    'assets.findByName': assets.findByName,
    'assets.merge': assets.merge,
    'tags.suggest': tags.suggest,
    'tags.usage': tags.usage,
    'tags.rename': tags.rename,
    'tags.addToFiles': tags.addToFiles,
    'tags.removeFromFiles': tags.removeFromFiles,
    'tags.addToFile': tags.addToFile,
    'tags.removeFromFile': tags.removeFromFile,
    'tags.addToAsset': tags.addToAsset,
    'tags.removeFromAsset': tags.removeFromAsset,
    'jobs.list': jobs.list,
    'jobs.operations': jobs.operations,
    'jobs.enqueue': jobs.enqueue,
    'jobs.activeIdsOfType': jobs.activeIdsOfType,
    'jobs.hasActiveDownloadForProfile': jobs.hasActiveDownloadForProfile,
    'siteCrawls.enqueueDownloads': crawls.enqueueDownloads,
    'maintenance.derive': (batchSize?: number) => ensureDerivedData(database, { batchSize }),
  };
}

/** The typed worker API, derived from the dispatch table to keep parameters and results in step. */
export type DatabaseOperations = ReturnType<typeof createDatabaseOperations>;
/** An explicitly allowed operation. */
export type DatabaseOperation = keyof DatabaseOperations;
