import { ACTIVE_JOB_STATUSES, CAPTION_FILE_JOB } from '@assetforge/contracts';
import type { CaptionTargetCounts, CaptionTargetEntry, CaptionTargetReader } from '@assetforge/core';
import { and, asc, gt, sql, type SQL } from 'drizzle-orm';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { analysableSql, targetWhere } from './analysis-target-reader.js';
import { qualified } from './qualified.js';
import { file, fileCaption, job } from './schema.js';

// The enumeration of the files a caption start covers: the targets of the analysis, with whether each file can carry
// a caption, the origin of its caption and whether a caption job of it is active.

const fileId = qualified(file, file.id);

/** The origin of the file's caption; null without one (served by the caption table's primary key). */
const originSql = sql`(select ${qualified(fileCaption, fileCaption.origin)} from ${fileCaption} where ${qualified(fileCaption, fileCaption.fileId)} = ${fileId})`;

/** An active caption job holds the file's dedupe key, the way `enqueue` would skip it (served by the dedupe index). */
const queuedSql = sql`exists (select 1 from ${job} where ${qualified(job, job.dedupeKey)} = ${`${CAPTION_FILE_JOB}:`} || ${fileId}
  and ${qualified(job, job.status)} in ${sql.raw(`(${ACTIVE_JOB_STATUSES.map((status) => `'${status}'`).join(', ')})`)})`;

/** The counts of a target without files. */
const EMPTY: CaptionTargetCounts = { notAnalysable: 0, alreadyQueued: 0, missing: 0, ai: 0, manual: 0 };

/**
 * The caption target reader on the workspace database.
 *
 * @param database the workspace database
 * @returns the reader
 */
export function createCaptionTargetReader(database: BetterSQLite3Database): CaptionTargetReader {
  return {
    page: (request) => targetPage(database, request),
    count: (request) => targetCount(database, request),
  };
}

/**
 * A stored origin as the port's origin. The column has no CHECK; anything but `ai` reads as `manual`, so a start
 * never takes it for a model's text.
 *
 * @param origin the stored origin; null without a caption
 * @returns the origin
 */
function originOf(origin: string | null): CaptionTargetEntry['origin'] {
  if (origin === null) return null;
  return origin === 'ai' ? 'ai' : 'manual';
}

/**
 * One keyset page of the target's files with whether each can carry a caption, its origin and whether it is queued.
 *
 * @param database the workspace database
 * @param request the target, the MIME types, the last id of the previous page and the limit
 * @returns the entries in id order
 */
async function targetPage(
  database: BetterSQLite3Database,
  request: Parameters<CaptionTargetReader['page']>[0],
): Promise<CaptionTargetEntry[]> {
  // One read transaction, so the tag ids and the page describe the same snapshot.
  return database.transaction(
    (transaction) => {
      const target = targetWhere(transaction, request.target);
      if (target === null || request.limit <= 0) return [];
      const rows = transaction
        .select({
          fileId: file.id,
          captionable: sql<number>`${analysableSql(request.mimeTypes)}`,
          origin: sql<string | null>`${originSql}`,
          queued: sql<number>`${queuedSql}`,
        })
        .from(file)
        .where(and(target.where, request.afterId === null ? undefined : gt(file.id, request.afterId)))
        .orderBy(asc(file.id))
        .limit(request.limit)
        .all();
      return rows.map((row) => ({
        fileId: row.fileId,
        captionable: row.captionable === 1,
        origin: originOf(row.origin),
        queued: row.queued === 1,
      }));
    },
    { behavior: 'deferred' },
  );
}

/**
 * The disjoint counts over every file of the target: a file that cannot carry a caption counts as such, a queued one
 * as queued whatever its caption, the rest by their caption.
 *
 * @param database the workspace database
 * @param request the target and the MIME types
 * @returns the counts
 */
async function targetCount(
  database: BetterSQLite3Database,
  request: Parameters<CaptionTargetReader['count']>[0],
): Promise<CaptionTargetCounts> {
  return database.transaction(
    (transaction) => {
      const target = targetWhere(transaction, request.target);
      if (target === null) return EMPTY;
      const captionable = analysableSql(request.mimeTypes);
      const waiting = sql`${captionable} and not ${queuedSql}`;
      const total = (condition: SQL) => sql<number>`coalesce(sum(${condition}), 0)`;
      const row = transaction
        .select({
          notAnalysable: total(sql`not ${captionable}`),
          alreadyQueued: total(sql`${captionable} and ${queuedSql}`),
          missing: total(sql`${waiting} and ${originSql} is null`),
          ai: total(sql`${waiting} and coalesce(${originSql} = 'ai', 0)`),
          manual: total(sql`${waiting} and coalesce(${originSql} <> 'ai', 0)`),
        })
        .from(file)
        .where(target.where)
        .get();
      return row ?? EMPTY;
    },
    { behavior: 'deferred' },
  );
}
