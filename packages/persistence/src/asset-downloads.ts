import { FILE_DOWNLOAD_JOB } from '@assetforge/contracts';
import type { Job } from '@assetforge/core';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { toJob } from './job-rows.js';
import { downloadTargetAssetId } from './payload-field.js';
import { job } from './schema.js';

// The waiting downloads that target one asset, which the asset trash cancels.

/**
 * The `file.download` jobs in `queued` or `retry_wait` whose payload (v1 or v2) targets the asset, oldest first; a
 * payload that is not JSON targets nothing.
 *
 * @param database the workspace database
 * @param assetId the asset
 * @returns the jobs
 */
export async function waitingDownloadsOfAsset(database: BetterSQLite3Database, assetId: string): Promise<Job[]> {
  return database
    .select()
    .from(job)
    .where(
      and(
        eq(job.type, FILE_DOWNLOAD_JOB),
        inArray(job.status, ['queued', 'retry_wait']),
        sql`${downloadTargetAssetId()} = ${assetId}`,
      ),
    )
    .orderBy(asc(job.createdAt), asc(job.id))
    .all()
    .map(toJob);
}
