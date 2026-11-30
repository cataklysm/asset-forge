import { ACTIVE_JOB_STATUSES, FILE_DOWNLOAD_JOB, FileDownloadPayloadSchema } from '@assetforge/contracts';
import type { JobRepository } from '@assetforge/core';
import { and, asc, eq, gt, inArray } from 'drizzle-orm';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { jsonField } from './payload-field.js';
import { qualified } from './qualified.js';
import { job } from './schema.js';

/**
 * Narrow queue activity queries; unrelated payloads are never decoded.
 * @param database workspace connection
 * @returns activity methods
 */
export function createJobActivityReader(
  database: BetterSQLite3Database,
): Pick<JobRepository, 'activeIdsOfType' | 'hasActiveDownloadForProfile'> {
  return {
    activeIdsOfType: (type) => activeIdsOfType(database, type),
    hasActiveDownloadForProfile: (profileId) => hasActiveDownloadForProfile(database, profileId),
  };
}

/**
 * @param database workspace connection
 * @param type job type
 * @returns active job ids in queue order, without loading their payloads
 */
async function activeIdsOfType(database: BetterSQLite3Database, type: string): Promise<string[]> {
  return database
    .select({ id: job.id })
    .from(job)
    .where(and(eq(job.type, type), inArray(job.status, [...ACTIVE_JOB_STATUSES])))
    .orderBy(asc(job.createdAt), asc(job.id))
    .all()
    .map((row) => row.id);
}

/**
 * SQL narrows candidates; full schema validation preserves the refusal of corrupt or obsolete payloads.
 * @param database workspace connection
 * @param profileId site profile
 * @returns true at the first valid active v2 download, reading bounded pages instead of materializing the queue
 */
async function hasActiveDownloadForProfile(database: BetterSQLite3Database, profileId: string): Promise<boolean> {
  let after: string | null = null;
  for (;;) {
    const rows = database
      .select({ id: job.id, payload: job.payload })
      .from(job)
      .where(
        and(
          eq(job.type, FILE_DOWNLOAD_JOB),
          inArray(job.status, [...ACTIVE_JOB_STATUSES]),
          eq(jsonField(qualified(job, job.payload), '$.v'), 2),
          eq(jsonField(qualified(job, job.payload), '$.siteProfileId'), profileId),
          after === null ? undefined : gt(job.id, after),
        ),
      )
      .orderBy(asc(job.id))
      .limit(100)
      .all();
    for (const row of rows) {
      const payload = FileDownloadPayloadSchema.safeParse(JSON.parse(row.payload));
      if (payload.success) return true;
    }
    if (rows.length < 100) return false;
    after = rows.at(-1)!.id;
  }
}
