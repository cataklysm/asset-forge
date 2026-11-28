import type { CaptionTargetReader } from '@assetforge/core';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';

// The enumeration of the files a caption start covers. A stub so far: no files.

/**
 * The caption target reader on the workspace database.
 *
 * @param _database the workspace database
 * @returns the reader
 */
export function createCaptionTargetReader(_database: BetterSQLite3Database): CaptionTargetReader {
  return {
    page: async () => [],
    count: async () => ({ notAnalysable: 0, alreadyQueued: 0, missing: 0, ai: 0, manual: 0 }),
  };
}
