import type { JobOperation } from '@assetforge/contracts';
import type { JobRepository } from '@assetforge/core';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { sql } from 'drizzle-orm';
import { job } from './schema.js';
import { jobListWhere } from './job-list.js';

/** Aggregate in SQLite before pagination, so large operations never split or require loading all jobs in the UI. */
export async function listJobOperations(
  database: BetterSQLite3Database,
  filter: Parameters<JobRepository['operations']>[0],
) {
  const where = jobListWhere({ ...filter });
  const matching = sql`select distinct coalesce(${job.operationId}, ${job.id}) from ${job} where ${where ?? sql`1`}`;
  const catalog = sql`with members as (
    select j.*, coalesce(j.operation_id,j.id) operation_key,
      coalesce(a.name, case when c.target is not null then c.target_asset_name end) asset_name
    from job j left join file f on f.id=j.file_id
    left join site_crawl c on j.type='site.crawl' and c.id=j.id
    left join asset a on a.id=coalesce(f.asset_id, json_extract(j.payload,'$.target.assetId'), json_extract(c.target,'$.assetId'))
  ), groups as (
    select operation_key id, min(operation_name) name, min(type) type,
      case when count(distinct asset_name)=1 then max(asset_name) else null end assetName,
      min(created_at) createdAt, count(*) total,
      sum(status='queued') queued, sum(status='running') running,
      sum(status in ('retry_wait','waiting_remote')) waiting,
      sum(status='succeeded') succeeded, sum(status='failed') failed, sum(status='cancelled') cancelled
    from members group by operation_key
  )`;
  return database.transaction(
    (reader) => ({
      items: reader.all<JobOperation>(sql`${catalog} select * from groups where id in (${matching})
      order by (queued+running+waiting > 0) desc, createdAt desc, id desc limit ${filter.limit} offset ${filter.offset}`),
      total:
        reader.get<{ n: number }>(
          sql`select count(distinct coalesce(${job.operationId}, ${job.id})) n from ${job} where ${where ?? sql`1`}`,
        )?.n ?? 0,
    }),
    { behavior: 'deferred' },
  );
}
