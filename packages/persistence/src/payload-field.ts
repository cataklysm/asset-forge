import { sql, type SQL } from 'drizzle-orm';
import { qualified } from './qualified.js';
import { job } from './schema.js';

// Fields of a job payload read in SQL. The column has no CHECK, so every read is guarded against a payload that is not
// JSON, which reads as null instead of making the statement throw.

/**
 * One field of a JSON column, null when the column does not hold JSON. `case` keeps `json_extract` away from such a
 * value, whatever order SQLite evaluates in.
 *
 * @param column the JSON column
 * @param path the JSON path, for example `$.target.assetId`
 * @returns the guarded expression
 */
export const jsonField = (column: SQL, path: string): SQL =>
  sql`case when json_valid(${column}) then json_extract(${column}, ${path}) end`;

/**
 * The asset a download payload (v1 or v2) targets; null for the inbox and for a payload that is not JSON.
 *
 * @returns the guarded expression over `job.payload`
 */
export const downloadTargetAssetId = (): SQL => jsonField(qualified(job, job.payload), '$.target.assetId');
